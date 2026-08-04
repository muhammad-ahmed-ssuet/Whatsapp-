// ─────────────────────────────────────────────────────────────────────────────
// Memory Repository
//
// Handles all database operations for the long-term memory table.
// Embeddings are stored as JSON strings and parsed on retrieval.
// ─────────────────────────────────────────────────────────────────────────────

import prisma from '../lib/db.js';
import { getEmbedding, cosineSimilarity } from '../services/embedding.service.js';
import logger from '../utils/logger.js';

const MAX_MEMORIES_PER_JID = 200; // Prune oldest when over this limit

// ── Save a memory ─────────────────────────────────────────────────────────────

/**
 * Saves a new memory fact for a conversation.
 * Generates its embedding and stores it as a JSON string.
 *
 * @param jid  - The WhatsApp JID this memory belongs to
 * @param fact - A plain-text extracted fact, e.g. "User's name is Ahmed"
 */
export async function saveMemory(jid: string, fact: string): Promise<void> {
  const embedding = await getEmbedding(fact);
  if (!embedding) return; // Silently skip if embeddings not configured

  try {
    await prisma.memory.create({
      data: {
        jid,
        fact,
        embedding: JSON.stringify(embedding),
      },
    });

    logger.debug({ jid, fact: fact.slice(0, 60) }, '🧠 Memory saved');

    // Prune oldest memories if over limit
    await pruneMemories(jid);
  } catch (err) {
    logger.error({ err, jid }, '❌ Failed to save memory');
  }
}

// ── Search memories ───────────────────────────────────────────────────────────

/**
 * Finds the most semantically relevant memories for a given query text.
 *
 * 1. Embeds the query text using Jina AI
 * 2. Loads all stored memories for this JID
 * 3. Computes cosine similarity between query and each memory
 * 4. Returns top N results above the similarity threshold
 *
 * @param jid      - The conversation JID to search within
 * @param query    - The current user message to find memories for
 * @param topN     - How many memories to return (default: 5)
 * @param minScore - Minimum similarity threshold (default: 0.65)
 * @returns        - Array of matching fact strings, most relevant first
 */
export async function searchMemories(
  jid: string,
  query: string,
  topN = 5,
  minScore = 0.65
): Promise<string[]> {
  const queryEmbedding = await getEmbedding(query);
  if (!queryEmbedding) return []; // Embeddings not configured

  try {
    const allMemories = await prisma.memory.findMany({
      where: { jid },
      select: { fact: true, embedding: true },
    });

    if (allMemories.length === 0) return [];

    // Score each memory by cosine similarity
    const scored = allMemories
      .map((m: { fact: string; embedding: string }) => {
        try {
          const vec = JSON.parse(m.embedding) as number[];
          return { fact: m.fact, score: cosineSimilarity(queryEmbedding, vec) };
        } catch {
          return { fact: m.fact, score: 0 };
        }
      })
      .filter((m: { fact: string; score: number }) => m.score >= minScore)
      .sort((a: { score: number }, b: { score: number }) => b.score - a.score)
      .slice(0, topN);

    logger.debug(
      { jid, query: query.slice(0, 40), found: scored.length },
      '🔍 Memory search complete'
    );

    return scored.map((m: { fact: string; score: number }) => m.fact);
  } catch (err) {
    logger.error({ err, jid }, '❌ Memory search failed');
    return [];
  }
}

// ── Pruning ───────────────────────────────────────────────────────────────────

/**
 * Keeps only the most recent MAX_MEMORIES_PER_JID memories for a JID.
 * Deletes the oldest entries to stay under the limit.
 */
async function pruneMemories(jid: string): Promise<void> {
  try {
    const count = await prisma.memory.count({ where: { jid } });
    if (count <= MAX_MEMORIES_PER_JID) return;

    const oldest = await prisma.memory.findMany({
      where: { jid },
      orderBy: { createdAt: 'asc' },
      take: count - MAX_MEMORIES_PER_JID,
      select: { id: true },
    });

    await prisma.memory.deleteMany({
      where: { id: { in: oldest.map((m: { id: string }) => m.id) } },
    });

    logger.debug({ jid, pruned: oldest.length }, '🗑️  Pruned old memories');
  } catch (err) {
    logger.error({ err, jid }, '❌ Memory pruning failed');
  }
}

// ── Count ─────────────────────────────────────────────────────────────────────

export async function countMemories(jid: string): Promise<number> {
  return prisma.memory.count({ where: { jid } });
}
