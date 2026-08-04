import 'dotenv/config';
import { createConnection } from './whatsapp/connection.js';
import { registerMessageHandler } from './whatsapp/events.js';
import { registerCallHandler } from './whatsapp/calls.js';
import { sendTextMessage } from './whatsapp/sender.js';
import { startMessageWorker, stopMessageWorker } from './workers/message.worker.js';
import { recoverMissedJobs } from './services/scheduler.service.js';
import { seedDefaultRules } from './repositories/rules.repo.js';
import logger from './utils/logger.js';
import { DisconnectReason, WASocket } from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import { startServer } from './server.js';

export async function startBot(): Promise<void> {
  let reconnectAttempts = 0;
  let isShuttingDown = false;
  let currentSock: WASocket | null = null;

  // Start the Web Dashboard server immediately
  const port = parseInt(process.env.PORT || '3000', 10);
  startServer(port);

  async function connect() {
    if (isShuttingDown) return;
    logger.info('🚀 Connecting to WhatsApp...');

    try {
      const sock = await createConnection();
      currentSock = sock;

      // Register all message and call event handlers on the new socket
      registerMessageHandler(sock);
      registerCallHandler(sock);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'open') {
          reconnectAttempts = 0; // Reset connection attempts on successful login
          logger.info('❇️ WhatsApp connection fully established!');

          // 1. Seed default reply rules
          await seedDefaultRules().catch((err) =>
            logger.error({ err }, '❌ Failed to seed default rules')
          );

          // 2. Start BullMQ scheduled message worker
          startMessageWorker(sock);

          // 3. Recover any missed scheduled messages
          await recoverMissedJobs().catch((err) =>
            logger.error({ err }, '❌ Failed to recover missed jobs')
          );

          // 4. Send online notification ping if configured
          const testJid = process.env.TEST_JID;
          if (testJid) {
            await sendTextMessage(
              sock,
              testJid,
              '🤖 Bot is online and ready!'
            ).catch((err) => logger.error({ err }, '❌ Failed to send startup notification'));
          }
        }

        if (connection === 'close') {
          // Clean up worker since socket is no longer active
          await stopMessageWorker().catch(() => {});

          const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
          const reason = (lastDisconnect?.error as Boom)?.output?.payload?.error;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut && !isShuttingDown;

          if (statusCode === DisconnectReason.loggedOut) {
            logger.error('🚫 Session logged out of WhatsApp. Please delete auth_sessions/ directory and scan again.');
            process.exit(1);
          }

          if (shouldReconnect) {
            reconnectAttempts++;
            // Exponential backoff reconnect delay: 3s -> 6s -> 12s -> 24s (capped at 30s)
            const delayMs = Math.min(3000 * Math.pow(2, reconnectAttempts - 1), 30000);
            logger.warn(
              { attempt: reconnectAttempts, delayMs, reason, statusCode },
              `⚠️ Connection lost. Retrying connection...`
            );
            setTimeout(connect, delayMs);
          }
        }
      });
    } catch (err) {
      if (!isShuttingDown) {
        reconnectAttempts++;
        const delayMs = Math.min(3000 * Math.pow(2, reconnectAttempts - 1), 30000);
        logger.error({ err, retryIn: `${delayMs / 1000}s` }, '💥 Connection instantiation failed. Retrying...');
        setTimeout(connect, delayMs);
      }
    }
  }

  // Start connection
  await connect();

  // ── Graceful shutdown handler ──────────────────────────────────────────────
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info({ signal }, '🛑 Shutting down bot gracefully...');

    await stopMessageWorker().catch(() => {});
    if (currentSock) {
      try {
        currentSock.end(undefined);
      } catch (err) {
        // Ignore socket end errors on shutdown
      }
    }
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
