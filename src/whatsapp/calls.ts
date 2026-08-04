import { WASocket, WACallEvent } from '@whiskeysockets/baileys';
import logger from '../utils/logger.js';
import { upsertContact } from '../repositories/contacts.repo.js';
import { saveMessage } from '../repositories/history.repo.js';
import { sendTextMessage } from './sender.js';

/**
 * Registers call event handler on the WhatsApp socket.
 * Handles incoming call offers, auto-rejects if enabled, and detects missed calls.
 */
export function registerCallHandler(sock: WASocket): void {
  sock.ev.on('call', async (calls: WACallEvent[]) => {
    for (const call of calls) {
      const fromJid = call.from;
      const callId = call.id;
      const status = call.status; // 'offer' | 'ringing' | 'timeout' | 'reject' | 'accept' | 'terminate'
      const isVideo = !!call.isVideo;

      logger.info(
        { from: fromJid, callId, status, isVideo },
        `📞 Call event received: status=${status}`
      );

      // Ensure the caller contact exists in our DB
      let contact;
      try {
        contact = await upsertContact(fromJid);
      } catch (err) {
        logger.error({ err, fromJid }, '❌ Failed to upsert contact for call');
      }

      // ── Action 1: Auto-Reject Incoming Calls ───────────────────────────────
      const autoReject = process.env.AUTO_REJECT_CALLS === 'true';

      if (status === 'offer') {
        logger.info({ from: fromJid, callId, isVideo }, '📞 Incoming call offer detected');

        // Log the call occurrence in conversation history
        try {
          await saveMessage({
            jid: fromJid,
            role: 'USER',
            content: `📞 [Incoming ${isVideo ? 'Video' : 'Voice'} Call]`,
            contactId: contact?.id,
          });
        } catch (err) {
          logger.error({ err }, '❌ Failed to save call notice to history');
        }

        if (autoReject) {
          logger.info({ from: fromJid, callId }, '🚫 Auto-rejecting call...');
          try {
            await sock.rejectCall(callId, fromJid);

            const rejectMessage =
              process.env.CALL_REJECT_MESSAGE ??
              'bhai abhi call nai utha sakta, thoda busy hun. text kar dena, reply kar deta hun 🙏';

            await sendTextMessage(sock, fromJid, rejectMessage);

            // Log our reject response in history
            await saveMessage({
              jid: fromJid,
              role: 'ASSISTANT',
              content: rejectMessage,
              contactId: contact?.id,
            });
          } catch (err) {
            logger.error({ err, fromJid, callId }, '❌ Failed to auto-reject call');
          }
        }
      }

      // ── Action 2: Missed Call Detection (Timeout / Unanswered) ────────────
      if (status === 'timeout') {
        logger.info({ from: fromJid, callId }, '📞 Call timed out (missed call)');

        // Log the missed call in conversation history
        try {
          await saveMessage({
            jid: fromJid,
            role: 'USER',
            content: `📞 [Missed ${isVideo ? 'Video' : 'Voice'} Call]`,
            contactId: contact?.id,
          });
        } catch (err) {
          logger.error({ err }, '❌ Failed to save missed call notice to history');
        }

        // If we didn't auto-reject it, notify them that we missed it
        if (!autoReject) {
          try {
            const missedMessage =
              process.env.CALL_MISSED_MESSAGE ??
              'bhai teri call miss hogai, maafi chahta hun. text kar dena reply kar deta hun 🙏';

            await sendTextMessage(sock, fromJid, missedMessage);

            // Log our missed call response in history
            await saveMessage({
              jid: fromJid,
              role: 'ASSISTANT',
              content: missedMessage,
              contactId: contact?.id,
            });
          } catch (err) {
            logger.error({ err, fromJid }, '❌ Failed to send missed call auto-text');
          }
        }
      }
    }
  });

  logger.info('✅ Call handler registered');
}
