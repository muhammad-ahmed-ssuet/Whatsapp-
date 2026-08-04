import { ConversationHistory, Role } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import logger from '../utils/logger.js';

/**
 * Saves a single message to conversation history.
 * Safe to call on every message — deduplicates by messageId.
 */
export async function saveMessage(opts: {
  jid: string;
  role: Role;
  content: string;
  messageId?: string;
  contactId?: string;
}): Promise<ConversationHistory | null> {
  try {
    const record = await prisma.conversationHistory.create({
      data: {
        jid: opts.jid,
        role: opts.role,
        content: opts.content,
        messageId: opts.messageId,
        contactId: opts.contactId,
      },
    });
    return record;
  } catch (err: any) {
    // P2002 = unique constraint violation (duplicate messageId) — safe to ignore
    if (err?.code === 'P2002') {
      logger.debug({ messageId: opts.messageId }, '⏭️  Duplicate message skipped');
      return null;
    }
    throw err;
  }
}

/**
 * Retrieves the last N messages for a JID, ordered oldest → newest.
 * Used to build the LLM context window in Phase 5.
 */
export async function getRecentHistory(
  jid: string,
  limit = 20
): Promise<ConversationHistory[]> {
  const rows = await prisma.conversationHistory.findMany({
    where: { jid },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  // Reverse so messages are chronological (oldest first) for LLM prompts
  return rows.reverse();
}

/**
 * Deletes all conversation history for a JID.
 * Useful for resetting context or GDPR-style deletion.
 */
export async function clearHistory(jid: string): Promise<number> {
  const { count } = await prisma.conversationHistory.deleteMany({
    where: { jid },
  });
  logger.info({ jid, count }, '🗑️  Conversation history cleared');
  return count;
}
