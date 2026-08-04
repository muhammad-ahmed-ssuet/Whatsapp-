import express from 'express';
import path from 'path';
import prisma from './lib/db.js';
import { listContacts } from './repositories/contacts.repo.js';
import { scheduleSend, cancelSend } from './services/scheduler.service.js';
import logger from './utils/logger.js';

const app = express();
app.use(express.json());

// Serve static files from the "public" directory
const __dirname = path.resolve();
app.use(express.static(path.join(__dirname, 'public')));

// ── GET /api/contacts ────────────────────────────────────────────────────────
app.get('/api/contacts', async (req, res) => {
  try {
    const contacts = await listContacts({ limit: 100 });
    res.json({ success: true, data: contacts });
  } catch (err: any) {
    logger.error({ err }, '❌ Failed to fetch contacts via API');
    res.status(500).json({ success: false, error: err.message || 'Internal Server Error' });
  }
});

// ── GET /api/scheduled ──────────────────────────────────────────────────────
app.get('/api/scheduled', async (req, res) => {
  try {
    const scheduled = await prisma.scheduledMessage.findMany({
      include: {
        contact: true,
      },
      orderBy: {
        scheduledAt: 'desc',
      },
    });
    res.json({ success: true, data: scheduled });
  } catch (err: any) {
    logger.error({ err }, '❌ Failed to fetch scheduled messages via API');
    res.status(500).json({ success: false, error: err.message || 'Internal Server Error' });
  }
});

// ── POST /api/schedule ──────────────────────────────────────────────────────
app.post('/api/schedule', async (req, res) => {
  try {
    const { jid, messageText, scheduledAt } = req.body;

    if (!jid || !messageText || !scheduledAt) {
      return res.status(400).json({ success: false, error: 'Missing jid, messageText, or scheduledAt' });
    }

    const date = new Date(scheduledAt);
    if (isNaN(date.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid date format' });
    }

    if (date.getTime() <= Date.now()) {
      return res.status(400).json({ success: false, error: 'Scheduled time must be in the future' });
    }

    const recordId = await scheduleSend(jid, messageText, date);
    res.json({ success: true, messageId: recordId });
  } catch (err: any) {
    logger.error({ err }, '❌ Failed to schedule message via API');
    res.status(500).json({ success: false, error: err.message || 'Internal Server Error' });
  }
});

// ── POST /api/cancel ────────────────────────────────────────────────────────
app.post('/api/cancel', async (req, res) => {
  try {
    const { id } = req.body;

    if (!id) {
      return res.status(400).json({ success: false, error: 'Missing scheduled message ID' });
    }

    await cancelSend(id);
    res.json({ success: true, message: `Scheduled message ${id} cancelled successfully.` });
  } catch (err: any) {
    logger.error({ err }, '❌ Failed to cancel scheduled message via API');
    res.status(500).json({ success: false, error: err.message || 'Internal Server Error' });
  }
});

// ── Boot Function ───────────────────────────────────────────────────────────
export function startServer(port: number = 3000): void {
  app.listen(port, () => {
    logger.info(`🌐 Web Dashboard Server is running at http://localhost:${port}`);
  });
}
