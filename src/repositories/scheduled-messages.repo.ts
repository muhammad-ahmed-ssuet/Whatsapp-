import { MessageStatus, ScheduledMessage } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';

/**
 * Creates a new scheduled message record in the database.
 * BullMQ (Phase 3) will read this and enqueue a job.
 */
export async function createScheduledMessage(data: {
  jid: string;
  messageText: string;
  scheduledAt: Date;
  contactId?: string;
  bullJobId?: string;
}): Promise<ScheduledMessage> {
  return prisma.scheduledMessage.create({ data });
}

/**
 * Marks a scheduled message as SENT.
 */
export async function markSent(id: string): Promise<ScheduledMessage> {
  return prisma.scheduledMessage.update({
    where: { id },
    data: { status: 'SENT', sentAt: new Date() },
  });
}

/**
 * Marks a scheduled message as FAILED with an error reason.
 */
export async function markFailed(
  id: string,
  error: string
): Promise<ScheduledMessage> {
  return prisma.scheduledMessage.update({
    where: { id },
    data: { status: 'FAILED', error },
  });
}

/**
 * Cancels a pending scheduled message.
 */
export async function cancelScheduledMessage(
  id: string
): Promise<ScheduledMessage> {
  return prisma.scheduledMessage.update({
    where: { id },
    data: { status: 'CANCELLED' },
  });
}

/**
 * Returns all PENDING messages due to be sent now or in the past.
 * Used as a safety net to re-enqueue any jobs missed during downtime.
 */
export async function getPendingDue(): Promise<ScheduledMessage[]> {
  return prisma.scheduledMessage.findMany({
    where: {
      status: 'PENDING',
      scheduledAt: { lte: new Date() },
    },
    orderBy: { scheduledAt: 'asc' },
  });
}

/**
 * Returns all PENDING messages. Startup recovery uses this to reconcile the
 * database with Redis without creating duplicate jobs.
 */
export async function getPendingMessages(): Promise<ScheduledMessage[]> {
  return prisma.scheduledMessage.findMany({
    where: { status: 'PENDING' },
    orderBy: { scheduledAt: 'asc' },
  });
}

/**
 * Links a BullMQ job ID to a scheduled message record.
 */
export async function linkBullJob(
  id: string,
  bullJobId: string
): Promise<ScheduledMessage> {
  return prisma.scheduledMessage.update({
    where: { id },
    data: { bullJobId },
  });
}
