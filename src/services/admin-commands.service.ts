import { WASocket } from '@whiskeysockets/baileys';
import { TriggerType } from '../generated/prisma/client.js';
import {
  getActiveRules,
  createRule,
  seedDefaultRules,
} from '../repositories/rules.repo.js';
import prisma from '../lib/db.js';
import { scheduleSend, cancelSend } from './scheduler.service.js';
import { refreshCache } from './rule-engine.service.js';
import { parseAndExecuteCommand } from './llm-commands.service.js';
import logger from '../utils/logger.js';

// ── Admin JID ─────────────────────────────────────────────────────────────
// Commands are only processed from your own number (TEST_JID).
// This prevents strangers from controlling your bot.

const ADMIN_JID = process.env.TEST_JID ?? '';

export function isAdminMessage(jid: string, fromMe?: boolean): boolean {
  if (fromMe) return true;

  const adminPhone = ADMIN_JID.split('@')[0];
  const userPhone = jid.split('@')[0];

  return adminPhone !== '' && adminPhone === userPhone;
}


/**
 * Returns true if the message looks like a bot command (starts with !)
 */
export function isBotCommand(text: string): boolean {
  return text.trim().startsWith('!');
}

// ── Command dispatcher ─────────────────────────────────────────────────────

/**
 * Parses and executes an admin command sent via WhatsApp.
 * Returns the response string to send back, or null on unknown command.
 *
 * Commands:
 *  !help                                         — show all commands
 *  !rules                                        — list all active rules
 *  !add keyword <trigger> | <response>           — add keyword rule
 *  !add regex <pattern> | <response>             — add regex rule
 *  !add any | <response>                         — add catch-all rule
 *  !delete <ruleId>                              — delete a rule
 *  !schedule <jid> <YYYY-MM-DDTHH:mm> <message> — schedule a message
 *  !cancel <scheduledMessageId>                  — cancel scheduled msg
 *  !ai <natural language>                        — LLM command parser
 */
export async function handleAdminCommand(
  sock: WASocket,
  fromJid: string,
  rawText: string
): Promise<void> {
  const text = rawText.trim();
  const [cmd, ...rest] = text.slice(1).split(' '); // strip '!' and split
  const args = rest.join(' ');

  let reply: string;

  try {
    switch (cmd.toLowerCase()) {

      // ── !ai (natural language → LLM tool calling) ─────────────────────
      case 'ai': {
        const hasOpenAi = process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.includes('your-');
        const hasAnthropic = process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_API_KEY.includes('your-');
        if (!hasOpenAi && !hasAnthropic) {
          reply = '❌ LLM/AI commands are not configured. Please add a valid OpenAI or Anthropic API key to your .env file.';
          break;
        }
        if (!args.trim()) {
          reply = '❌ Usage: `!ai <natural language command>`\nExample: `!ai schedule a message to 9230... tomorrow at 9am saying Good morning!`';
          break;
        }
        await parseAndExecuteCommand(sock, fromJid, args);
        return; // parseAndExecuteCommand sends its own reply
      }

      // ── !help ─────────────────────────────────────────────────────────
      case 'help':
        reply = buildHelpText();
        break;

      // ── !rules ────────────────────────────────────────────────────────
      case 'rules': {
        const rules = await getActiveRules();
        if (rules.length === 0) {
          reply = '📭 No active rules found.';
        } else {
          const lines = rules.map(
            (r, i) =>
              `*${i + 1}. ${r.name}*\n` +
              `   Type: ${r.triggerType}\n` +
              `   Trigger: \`${r.triggerValue}\`\n` +
              `   Response: ${r.response.slice(0, 60)}${r.response.length > 60 ? '…' : ''}\n` +
              `   ID: \`${r.id}\``
          );
          reply = `📋 *Active Rules (${rules.length}):*\n\n${lines.join('\n\n')}`;
        }
        break;
      }

      // ── !add ──────────────────────────────────────────────────────────
      case 'add': {
        const [typeStr, ...rest2] = args.split(' ');
        const body = rest2.join(' ');
        const pipeIdx = body.indexOf('|');

        if (pipeIdx === -1) {
          reply = '❌ Format: `!add keyword <trigger> | <response>`';
          break;
        }

        const triggerValue = body.slice(0, pipeIdx).trim();
        const response     = body.slice(pipeIdx + 1).trim();

        const typeMap: Record<string, TriggerType> = {
          keyword: 'KEYWORD',
          regex:   'REGEX',
          any:     'ANY',
        };

        const triggerType = typeMap[typeStr?.toLowerCase()];
        if (!triggerType) {
          reply = '❌ Type must be `keyword`, `regex`, or `any`';
          break;
        }

        if (!response) {
          reply = '❌ Response cannot be empty';
          break;
        }

        const rule = await createRule({
          name: `${triggerType}: ${triggerValue.slice(0, 30)}`,
          triggerType,
          triggerValue: triggerType === 'ANY' ? '*' : triggerValue,
          response,
          priority: 0,
        });

        refreshCache(); // Immediately reload rule cache
        reply = `✅ Rule created!\nID: \`${rule.id}\`\nType: ${triggerType}\nTrigger: \`${rule.triggerValue}\``;
        break;
      }

      // ── !delete ───────────────────────────────────────────────────────
      case 'delete': {
        const ruleId = args.trim();
        if (!ruleId) {
          reply = '❌ Usage: `!delete <ruleId>`';
          break;
        }

        await prisma.autoReplyRule.update({
          where: { id: ruleId },
          data: { isActive: false },
        });

        refreshCache();
        reply = `🗑️ Rule \`${ruleId}\` deactivated.`;
        break;
      }

      // ── !schedule ─────────────────────────────────────────────────────
      case 'schedule': {
        // Format: !schedule <jid> <ISO-datetime> <message text>
        // Example: !schedule 923001234567@s.whatsapp.net 2025-01-10T09:00 Good morning!
        const parts  = args.split(' ');
        const jid    = parts[0];
        const dtStr  = parts[1];
        const msgTxt = parts.slice(2).join(' ');

        if (!jid || !dtStr || !msgTxt) {
          reply =
            '❌ Format: `!schedule <jid> <YYYY-MM-DDTHH:mm> <message>`\n' +
            'Example: `!schedule 923001234567@s.whatsapp.net 2025-01-10T09:00 Good morning!`';
          break;
        }

        const scheduledAt = new Date(dtStr);
        if (isNaN(scheduledAt.getTime())) {
          reply = `❌ Invalid date: \`${dtStr}\`. Use ISO format: \`2025-01-10T09:00\``;
          break;
        }

        const recordId = await scheduleSend(jid, msgTxt, scheduledAt);
        reply =
          `📅 Message scheduled!\n` +
          `To: \`${jid}\`\n` +
          `At: ${scheduledAt.toLocaleString()}\n` +
          `ID: \`${recordId}\``;
        break;
      }

      // ── !cancel ───────────────────────────────────────────────────────
      case 'cancel': {
        const recordId = args.trim();
        if (!recordId) {
          reply = '❌ Usage: `!cancel <scheduledMessageId>`';
          break;
        }

        await cancelSend(recordId);
        reply = `🗑️ Scheduled message \`${recordId}\` cancelled.`;
        break;
      }

      default:
        reply = `❓ Unknown command: \`!${cmd}\`\nSend \`!help\` to see all commands.`;
    }
  } catch (err: any) {
    logger.error({ err, cmd }, '❌ Admin command error');
    reply = `❌ Error: ${err?.message ?? 'Unknown error'}`;
  }

  await sock.sendMessage(fromJid, { text: reply });
}

// ── Help text ──────────────────────────────────────────────────────────────

function buildHelpText(): string {
  return (
    `🤖 *Bot Admin Commands*\n\n` +
    `*🧠 AI (Natural Language):*\n` +
    `• \`!ai schedule msg to 923...@s.whatsapp.net tmr 9am: Hi!\`\n` +
    `• \`!ai add rule: if someone says price reply with $50\`\n` +
    `• \`!ai show me all rules\`\n\n` +
    `*📋 Rules (manual):*\n` +
    `• \`!rules\` — list all active rules\n` +
    `• \`!add keyword <trigger> | <response>\`\n` +
    `• \`!add regex <pattern> | <response>\`\n` +
    `• \`!add any | <response>\` — catch-all\n` +
    `• \`!delete <ruleId>\` — deactivate a rule\n\n` +
    `*📅 Scheduler (manual):*\n` +
    `• \`!schedule <jid> <YYYY-MM-DDTHH:mm> <msg>\`\n` +
    `• \`!cancel <messageId>\`\n\n` +
    `*Example:*\n` +
    `\`!add keyword price | Our prices start at $50 💰\`\n` +
    `\`!ai remind 923001234567@s.whatsapp.net tomorrow at 9am to check email\``
  );
}
