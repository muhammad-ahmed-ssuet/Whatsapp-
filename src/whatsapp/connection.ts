import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  WASocket,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import qrcode from 'qrcode-terminal';
import path from 'path';
import logger from '../utils/logger.js';

const SESSION_DIR = path.resolve(process.env.SESSION_DIR ?? './auth_sessions');

export async function createConnection(): Promise<WASocket> {
  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const { version, isLatest } = await fetchLatestBaileysVersion();

  logger.info({ version, isLatest }, '🔍 Baileys version');

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger.child({ module: 'signal-store' }) as any),
    },
    printQRInTerminal: false, // we handle QR ourselves for cleaner output
    logger: logger.child({ module: 'baileys' }) as any,
    browser: ['WhatsApp Bot', 'Chrome', '120.0.0'],
    syncFullHistory: false,     // don't pull entire message history on connect
    markOnlineOnConnect: false, // don't show the bot as "online" unless messaging
  });

  // ── QR code & basic state logging ──────────────────────────────────────────
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      logger.info('📱 Scan the QR code below with WhatsApp > Linked Devices:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
      const reason = (lastDisconnect?.error as Boom)?.output?.payload?.error;
      logger.warn({ statusCode, reason }, '⚠️  Connection closed');
    }

    if (connection === 'open') {
      logger.info('✅ Connected to WhatsApp!');
    }
  });

  // ── Persist credentials on every update ────────────────────────────────────
  sock.ev.on('creds.update', saveCreds);

  return sock;
}
