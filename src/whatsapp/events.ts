import { WASocket, proto, downloadMediaMessage } from '@whiskeysockets/baileys';
import fs from 'fs';
import path from 'path';
import logger from '../utils/logger.js';
import { upsertContact } from '../repositories/contacts.repo.js';
import { saveMessage } from '../repositories/history.repo.js';
import { matchRule } from '../services/rule-engine.service.js';
import {
  isBotCommand,
  isAdminMessage,
  handleAdminCommand,
} from '../services/admin-commands.service.js';
import { generateContextualReply } from '../services/llm-reply.service.js';
import { extractAndSaveMemories } from '../services/memory-extractor.service.js';
import { transcribeAudio } from '../services/transcription.service.js';
import { sendTextMessage } from './sender.js';

/**
 * Registers all incoming message event handlers on the socket.
 *
 * Pipeline per message:
 *  1. Filter noise (echoes, status, no-content)
 *  2. Persist contact + message to DB
 *  3. If admin command (!cmd) → handle and return
 *  4. If contact is blocked → skip
 *  5. Run rule engine → send matched response
 *  6. No match → LLM generates a contextual human-like reply
 */
export function registerMessageHandler(sock: WASocket): void {
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (msg.key.remoteJid === 'status@broadcast') continue;
      if (!msg.message) continue;

      // ── Skip group chats — bot only handles 1-on-1 private conversations ──
      if (msg.key.remoteJid?.endsWith('@g.us')) continue;

      const jid        = msg.key.remoteJid!;
      const senderName = msg.pushName ?? 'Unknown';
      let text         = extractText(msg);

      // ── Process Audio/Voice Messages ──────────────────────────────────
      const isAudio = !!msg.message?.audioMessage;
      let tempAudioPath: string | null = null;

      if (isAudio) {
        try {
          logger.info({ jid, messageId: msg.key.id }, '🎙️  Audio message detected, downloading...');
          const buffer = await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger: logger as any,
              reuploadRequest: sock.updateMediaMessage,
            }
          );

          const tempDir = path.join(process.cwd(), 'temp');
          if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
          }

          tempAudioPath = path.join(tempDir, `audio_${Date.now()}_${msg.key.id}.ogg`);
          await fs.promises.writeFile(tempAudioPath, buffer);

          const transcription = await transcribeAudio(tempAudioPath);
          if (transcription) {
            text = transcription;
            logger.info({ jid, text }, '🎙️  Audio transcribed successfully');
          }
        } catch (err) {
          logger.error({ err, jid }, '❌ Failed to download/transcribe audio message');
        } finally {
          if (tempAudioPath && fs.existsSync(tempAudioPath)) {
            await fs.promises.unlink(tempAudioPath).catch(() => {});
          }
        }
      }

      // Skip messages sent by ourselves, UNLESS it's an admin command in the self-chat JID
      const isSelfChat = msg.key.remoteJid?.split(':')[0] === sock.user?.id?.split(':')[0];
      const isCommand  = text && isBotCommand(text);
      if (msg.key.fromMe && !(isSelfChat && isCommand)) continue;

      logger.info(
        {
          from: jid,
          sender: senderName,
          text: text ?? '[non-text message]',
          messageId: msg.key.id,
        },
        '📨 Message received'
      );

      // ── 1. Persist contact ─────────────────────────────────────────────
      let contact;
      try {
        contact = await upsertContact(jid, msg.pushName ?? undefined);
      } catch (err) {
        logger.error({ err, jid }, '❌ Failed to upsert contact');
      }

      // ── 2. Persist message to history ──────────────────────────────────
      if (text) {
        try {
          await saveMessage({
            jid,
            role: 'USER',
            content: text,
            messageId: msg.key.id ?? undefined,
            contactId: contact?.id,
          });
        } catch (err) {
          logger.error({ err }, '❌ Failed to save message to history');
        }
      }

      // ── 3. Admin commands (only from your own number) ──────────────────
      if (text && isBotCommand(text)) {
        const isAdmin = isAdminMessage(jid, !!msg.key.fromMe);
        if (isAdmin) {
          logger.info({ jid, cmd: text.split(' ')[0] }, '🛠️  Admin command received');
          await handleAdminCommand(sock, jid, text).catch((err) =>
            logger.error({ err }, '❌ Admin command failed')
          );
          continue; // Don't run rule engine for admin commands
        } else {
          logger.warn(
            { jid, text, expectedAdminJid: process.env.TEST_JID },
            '⚠️ Unauthorized command attempt. To authorize this JID, set TEST_JID in your .env file to this sender JID.'
          );
          continue;
        }
      }

      // ── 4. Skip blocked contacts ───────────────────────────────────────
      if (contact?.isBlocked) {
        logger.debug({ jid }, '🚫 Skipping blocked contact');
        continue;
      }

      // ── 5. Rule engine — only process text messages ────────────────────
      if (!text) continue;

      let replyText: string | null = null;
      let match: Awaited<ReturnType<typeof matchRule>> = null;

      try {
        match = await matchRule(text);

        if (match) {
          replyText = match.response;
          logger.info(
            { jid, ruleName: match.rule.name, ruleId: match.rule.id },
            '🎯 Rule matched — sending canned response'
          );
        } else {
          // ── 6. No rule matched — LLM contextual reply ─────────────────
          const hasOpenAi    = isApiKeyConfigured(process.env.OPENAI_API_KEY);
          const hasAnthropic = isApiKeyConfigured(process.env.ANTHROPIC_API_KEY);
          const hasGroq      = isApiKeyConfigured(process.env.GROQ_API_KEY);
          const llmEnabled   = hasOpenAi || hasAnthropic || hasGroq;

          if (llmEnabled) {
            logger.info({ jid }, '🧠 No rule matched — escalating to LLM');
            replyText = await generateContextualReply(jid, text);
          } else {
            logger.info({ jid, text: text.slice(0, 50) }, '🤷 No rule matched (LLM not configured)');
          }
        }
      } catch (err) {
        logger.error({ err, jid }, '❌ Rule engine error');
      }

      // ── Send the reply if we have one ──────────────────────────────────
      if (replyText) {
        try {
          await sendTextMessage(sock, jid, replyText);

          // Save bot reply to history
          await saveMessage({
            jid,
            role: 'ASSISTANT',
            content: replyText,
            contactId: contact?.id,
          }).catch((err) =>
            logger.error({ err }, '❌ Failed to save bot reply to history')
          );

          logger.info({ to: jid }, '📤 Auto-reply sent');

          // ── Background memory extraction (LLM replies only) ─────────────
          // Only extract when the LLM replied — not for canned rule responses.
          // match is null when LLM handled it; defined when a rule handled it.
          if (text && !match) {
            extractAndSaveMemories(jid, text, replyText).catch((err) =>
              logger.error({ err }, '❌ Background memory extraction failed')
            );
          }
        } catch (err) {
          logger.error({ err, jid }, '❌ Failed to send auto-reply');
        }
      }
    }
  });

  logger.info('✅ Message handler registered');
}

// ── Text extraction ────────────────────────────────────────────────────────

/**
 * Extracts plain text from any message type.
 */
function extractText(msg: proto.IWebMessageInfo): string | undefined {
  const m = msg.message;
  if (!m) return undefined;

  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    undefined
  );
}

/**
 * Checks if a configured API key is valid and not a placeholder template.
 */
function isApiKeyConfigured(key: string | undefined): boolean {
  if (!key) return false;
  const k = key.toLowerCase();
  return !k.includes('your-') && !k.includes('placeholder') && k.trim() !== '';
}
