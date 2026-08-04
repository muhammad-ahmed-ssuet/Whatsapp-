import { WASocket } from '@whiskeysockets/baileys';
import logger from '../utils/logger.js';

// ── Helpers ────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Introduces a realistic single-character typo into a text.
 * Swaps one character with an adjacent keyboard key at random.
 * Only applied to texts of 5+ characters.
 */
function introduceTypo(text: string): string {
  if (text.length < 5) return text;

  // Adjacent keyboard characters for realism
  const adjacentKeys: Record<string, string> = {
    a: 's', b: 'v', c: 'v', d: 's', e: 'r', f: 'g', g: 'f', h: 'g',
    i: 'o', j: 'h', k: 'l', l: 'k', m: 'n', n: 'm', o: 'p', p: 'o',
    q: 'w', r: 'e', s: 'a', t: 'r', u: 'y', v: 'b', w: 'e', x: 'z',
    y: 'u', z: 'x',
  };

  // Pick a random lowercase character position to corrupt
  const indices = [...text].reduce<number[]>((acc, ch, i) => {
    if (adjacentKeys[ch.toLowerCase()]) acc.push(i);
    return acc;
  }, []);

  if (indices.length === 0) return text;

  const pos = indices[Math.floor(Math.random() * indices.length)];
  const ch  = text[pos].toLowerCase();
  const typoChar = adjacentKeys[ch] ?? ch;

  return text.slice(0, pos) + typoChar + text.slice(pos + 1);
}

/**
 * Simulates human typing: sends "composing" presence and waits a delay
 * proportional to message length (60ms per char, capped 1s – 6s).
 */
async function simulateTyping(sock: WASocket, jid: string, text: string): Promise<void> {
  try {
    await sock.sendPresenceUpdate('composing', jid);
    const delay = Math.min(Math.max(text.length * 60, 1000), 6000);
    logger.debug({ to: jid, delayMs: delay }, '⏳ Simulating typing...');
    await sleep(delay);
  } catch {
    // Non-fatal — presence failures are common on reconnect
  }
}

/**
 * Resets presence back to "paused" after message send.
 */
async function stopTyping(sock: WASocket, jid: string): Promise<void> {
  try {
    await sock.sendPresenceUpdate('paused', jid);
  } catch {
    // Ignore
  }
}

// ── Core pipeline ──────────────────────────────────────────────────────────

/**
 * Runs the full human-like sender pipeline:
 * 1. Optionally corrupt message with a typo (5% chance)
 * 2. Simulate typing presence for a realistic delay
 * 3. Send the (possibly corrupted) message
 * 4. If a typo was introduced, wait 1-2 seconds then send correction
 * 5. Reset presence to paused
 */
async function runSenderPipeline(
  sock: WASocket,
  jid: string,
  text: string,
  sendFn: (payload: string) => Promise<any>
): Promise<void> {
  const isHumanLike = process.env.HUMAN_LIKE_DELAY === 'true';

  // ── Typo simulation (5% probability) ──────────────────────────────────
  const TYPO_CHANCE = 0.05;
  const shouldTypo  = isHumanLike && Math.random() < TYPO_CHANCE;
  const outgoing    = shouldTypo ? introduceTypo(text) : text;

  if (isHumanLike) await simulateTyping(sock, jid, outgoing);

  // ── Send primary message ───────────────────────────────────────────────
  await sendFn(outgoing);

  if (shouldTypo) {
    // Wait a realistic human "oh wait I made a typo" delay: 1.2s – 2.5s
    const correctionDelay = 1200 + Math.random() * 1300;
    await sleep(correctionDelay);

    // WhatsApp convention: corrections sent as standalone "*corrected text"
    const correction = `*${text}`;
    if (isHumanLike) await simulateTyping(sock, jid, correction);
    await sendFn(correction);

    logger.debug({ to: jid }, '✏️  Typo correction sent');
  }

  if (isHumanLike) await stopTyping(sock, jid);
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Sends a plain-text message with full human-like cadence simulation.
 *
 * @param sock - Active Baileys socket
 * @param jid  - Recipient JID
 * @param text - Message text to send
 */
export async function sendTextMessage(
  sock: WASocket,
  jid: string,
  text: string
): Promise<void> {
  try {
    await runSenderPipeline(sock, jid, text, async (payload) => {
      await sock.sendMessage(jid, { text: payload });
    });
    logger.info({ to: jid, preview: text.slice(0, 60) }, '📤 Message sent');
  } catch (err) {
    logger.error({ err, to: jid }, '❌ Failed to send message');
    throw err;
  }
}

/**
 * Sends a quoted reply with full human-like cadence simulation.
 *
 * @param sock       - Active Baileys socket
 * @param jid        - Recipient JID
 * @param text       - Reply text
 * @param quotedMsg  - The original message to quote
 */
export async function sendReply(
  sock: WASocket,
  jid: string,
  text: string,
  quotedMsg: Parameters<WASocket['sendMessage']>[1] extends { quoted?: infer Q } ? Q : never
): Promise<void> {
  try {
    await runSenderPipeline(sock, jid, text, async (payload) => {
      await sock.sendMessage(jid, { text: payload }, { quoted: quotedMsg as any });
    });
    logger.info({ to: jid, preview: text.slice(0, 60) }, '↩️  Reply sent');
  } catch (err) {
    logger.error({ err, to: jid }, '❌ Failed to send reply');
    throw err;
  }
}
