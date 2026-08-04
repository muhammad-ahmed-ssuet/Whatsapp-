import { Worker, Job } from 'bullmq';
import { WASocket } from '@whiskeysockets/baileys';
import { getWorkerConnection } from '../lib/redis.js';
import { MESSAGE_QUEUE_NAME, SendMessageJobData } from '../queues/message.queue.js';
import { markSent, markFailed } from '../repositories/scheduled-messages.repo.js';
import { saveMessage } from '../repositories/history.repo.js';
import { sendTextMessage } from '../whatsapp/sender.js';
import logger from '../utils/logger.js';


let worker: Worker<SendMessageJobData> | null = null;

/**
 * Starts the BullMQ worker that processes scheduled message jobs.
 * Must be called after the WhatsApp socket is open.
 *
 * @param sock - The active Baileys socket used to send messages
 */
export function startMessageWorker(sock: WASocket): Worker<SendMessageJobData> {
  if (worker) {
    logger.warn('⚠️  Message worker already running');
    return worker;
  }

  worker = new Worker<SendMessageJobData>(
    MESSAGE_QUEUE_NAME,
    async (job: Job<SendMessageJobData>) => {
      const { scheduledMessageId, jid, messageText } = job.data;

      logger.info(
        { jobId: job.id, jid, scheduledMessageId },
        '⚙️  Processing scheduled message job'
      );

      // ── Send via WhatsApp ────────────────────────────────────────────────
      await sendTextMessage(sock, jid, messageText);
      logger.info({ jid, preview: messageText.slice(0, 60) }, '📤 Scheduled message sent');

      // ── Update DB status → SENT ──────────────────────────────────────────
      await markSent(scheduledMessageId);

      // ── Save to conversation history ────────────────────────────────────
      await saveMessage({
        jid,
        role: 'ASSISTANT',
        content: messageText,
      });
    },
    {
      connection: getWorkerConnection(),
      concurrency: 5,
    }
  );

  // ── Event hooks ───────────────────────────────────────────────────────────
  worker.on('completed', (job) => {
    logger.info({ jobId: job.id }, '✅ Job completed');
  });

  worker.on('failed', async (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, '❌ Job failed');

    if (job?.data?.scheduledMessageId) {
      await markFailed(job.data.scheduledMessageId, err.message).catch(() => {
        // Don't throw — we're already in an error handler
      });
    }
  });

  worker.on('error', (err) => {
    logger.error({ err }, '❌ Worker error');
  });

  logger.info('⚙️  Message worker started');
  return worker;
}

/**
 * Gracefully shuts down the worker.
 * Waits for any in-progress jobs to complete before closing.
 */
export async function stopMessageWorker(): Promise<void> {
  if (!worker) return;
  await worker.close();
  worker = null;
  logger.info('🛑 Message worker stopped');
}
