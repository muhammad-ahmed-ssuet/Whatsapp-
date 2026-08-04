import { Queue } from 'bullmq';
import { getQueueConnection } from '../lib/redis.js';
import logger from '../utils/logger.js';

// ── Job payload types ──────────────────────────────────────────────────────

export interface SendMessageJobData {
  scheduledMessageId: string; // DB record ID — worker updates status after send
  jid: string;                // WhatsApp recipient JID
  messageText: string;        // Text to send
}

// ── Queue definition ───────────────────────────────────────────────────────

export const MESSAGE_QUEUE_NAME = 'send-message';

export const messageQueue = new Queue<SendMessageJobData>(MESSAGE_QUEUE_NAME, {
  connection: getQueueConnection(),
  defaultJobOptions: {
    attempts: 3,            // Retry up to 3 times on failure
    backoff: {
      type: 'exponential',
      delay: 5_000,         // 5s → 25s → 125s between retries
    },
    removeOnComplete: { count: 100 },  // Keep last 100 completed jobs
    removeOnFail:    { count: 200 },   // Keep last 200 failed jobs for debugging
  },
});

// ── Schedule a message ─────────────────────────────────────────────────────

/**
 * Enqueues a "send message" job to run at a specific future time.
 *
 * @param data        - Job payload (jid, text, DB record ID)
 * @param scheduledAt - When to deliver the message (Date object)
 * @returns           - The BullMQ job ID
 */
export async function scheduleMessage(
  data: SendMessageJobData,
  scheduledAt: Date
): Promise<string> {
  const delay = scheduledAt.getTime() - Date.now();

  if (delay < 0) {
    throw new Error(
      `scheduledAt is in the past: ${scheduledAt.toISOString()}`
    );
  }

  const job = await messageQueue.add(
    MESSAGE_QUEUE_NAME,
    data,
    {
      delay,
      jobId: data.scheduledMessageId,
    }
  );

  logger.info(
    {
      jobId: job.id,
      jid: data.jid,
      scheduledAt: scheduledAt.toISOString(),
      delayMs: delay,
    },
    '📅 Message scheduled'
  );

  return job.id!;
}

/**
 * Cancels a scheduled job by its BullMQ job ID.
 * Only works if the job hasn't been picked up by the worker yet.
 */
export async function cancelScheduledJob(jobId: string): Promise<boolean> {
  const job = await messageQueue.getJob(jobId);
  if (!job) {
    logger.warn({ jobId }, '⚠️  Job not found for cancellation');
    return false;
  }

  await job.remove();
  logger.info({ jobId }, '🗑️  Scheduled job cancelled');
  return true;
}
