import { scheduleMessage, cancelScheduledJob } from '../queues/message.queue.js';
import {
  createScheduledMessage,
  cancelScheduledMessage,
  linkBullJob,
  getPendingMessages,
  markFailed,
} from '../repositories/scheduled-messages.repo.js';
import { findContactByJid } from '../repositories/contacts.repo.js';
import prisma from '../lib/db.js';
import logger from '../utils/logger.js';


// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Schedules a WhatsApp message to be sent at a future time.
 *
 * Usage example:
 *   await scheduleSend('923001234567@s.whatsapp.net', 'Hello!', new Date('2025-01-01T09:00:00'));
 *
 * @param jid         - Recipient WhatsApp JID
 * @param messageText - Text to send
 * @param scheduledAt - Future Date when the message should be sent
 * @returns           - The DB record ID of the scheduled message
 */
export async function scheduleSend(
  jid: string,
  messageText: string,
  scheduledAt: Date
): Promise<string> {
  validateScheduledAt(scheduledAt);

  // 1. Look up contact (optional — for foreign key linking)
  const contact = await findContactByJid(jid).catch(() => null);

  // 2. Create the DB record first (status = PENDING)
  const record = await createScheduledMessage({
    jid,
    messageText,
    scheduledAt,
    contactId: contact?.id,
  });

  let bullJobId: string;
  try {
    // 3. Enqueue the BullMQ job with the delay
    bullJobId = await scheduleMessage(
      {
        scheduledMessageId: record.id,
        jid,
        messageText,
      },
      scheduledAt
    );

    // 4. Link the BullMQ job ID back to the DB record (for cancellation)
    await linkBullJob(record.id, bullJobId);
  } catch (err: any) {
    await markFailed(record.id, err?.message ?? 'Failed to enqueue scheduled message').catch(() => {});
    throw err;
  }

  logger.info(
    {
      recordId: record.id,
      bullJobId,
      jid,
      scheduledAt: scheduledAt.toISOString(),
    },
    '📅 Message scheduled successfully'
  );

  return record.id;
}

/**
 * Cancels a previously scheduled message.
 *
 * @param recordId - The DB record ID returned by scheduleSend()
 */
export async function cancelSend(recordId: string): Promise<void> {
  const record = await prisma.scheduledMessage.findUnique({
    where: { id: recordId },
  });

  if (!record) {
    throw new Error(`Scheduled message not found: ${recordId}`);
  }

  if (record.status !== 'PENDING') {
    throw new Error(`Cannot cancel message with status: ${record.status}`);
  }

  // Cancel the BullMQ job (if still pending in queue)
  if (record.bullJobId) {
    await cancelScheduledJob(record.bullJobId);
  }

  // Mark DB record as CANCELLED
  await cancelScheduledMessage(recordId);

  logger.info({ recordId }, '🗑️  Scheduled message cancelled');
}

/**
 * Recovery function — re-enqueues any PENDING messages that were missed
 * because the bot was offline when they were due.
 * Call this once on startup.
 */
export async function recoverMissedJobs(): Promise<void> {
  const pending = await getPendingMessages();

  if (pending.length === 0) {
    logger.info('✅ No pending scheduled messages to recover');
    return;
  }

  logger.warn({ count: pending.length }, '⚡ Reconciling pending scheduled messages...');

  for (const msg of pending) {
    const isOverdue = msg.scheduledAt.getTime() <= Date.now();
    const sendAt = isOverdue ? new Date(Date.now() + 1_000) : msg.scheduledAt;

    const bullJobId = await scheduleMessage(
      {
        scheduledMessageId: msg.id,
        jid: msg.jid,
        messageText: msg.messageText,
      },
      sendAt
    );

    await linkBullJob(msg.id, bullJobId);
    logger.info(
      { recordId: msg.id, jid: msg.jid, scheduledAt: sendAt.toISOString(), isOverdue },
      '🔄 Pending scheduled message reconciled'
    );
  }
}

function validateScheduledAt(scheduledAt: Date): void {
  if (isNaN(scheduledAt.getTime())) {
    throw new Error('scheduledAt is invalid');
  }

  if (scheduledAt.getTime() <= Date.now()) {
    throw new Error(`scheduledAt must be in the future: ${scheduledAt.toISOString()}`);
  }
}
