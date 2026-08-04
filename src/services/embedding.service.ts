// ─────────────────────────────────────────────────────────────────────────────
// Embedding Service — Jina AI
//
// Converts text into a 512-dimensional float vector using Jina AI's
// embedding API (jina-embeddings-v3). Free tier: 1M tokens/month.
//
// Docs: https://jina.ai/embeddings/
// ─────────────────────────────────────────────────────────────────────────────

import logger from '../utils/logger.js';

const JINA_API_URL = 'https://api.jina.ai/v1/embeddings';
const JINA_MODEL   = 'jina-embeddings-v3';

/**
 * Converts a piece of text into a 512-dimensional embedding vector.
 * Returns null if the API key is missing or the request fails.
 *
 * @param text - The text to embed (e.g. a memory fact or a user message)
 * @returns    - Float array of length 512, or null on failure
 */
export async function getEmbedding(text: string): Promise<number[] | null> {
  const apiKey = process.env.JINA_API_KEY;

  if (!apiKey || apiKey.includes('your-') || apiKey.trim() === '') {
    logger.warn('⚠️  JINA_API_KEY not configured — semantic memory disabled');
    return null;
  }

  try {
    const response = await fetch(JINA_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: JINA_MODEL,
        task: 'text-matching',
        dimensions: 512,
        input: [text],
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      logger.error({ status: response.status, body }, '❌ Jina embedding API error');
      return null;
    }

    const json = await response.json() as { data: { embedding: number[] }[] };
    return json.data[0]?.embedding ?? null;
  } catch (err) {
    logger.error({ err }, '❌ Failed to call Jina embedding API');
    return null;
  }
}

// ── Similarity Math ──────────────────────────────────────────────────────────

/**
 * Computes cosine similarity between two vectors.
 * Returns a value between -1 (opposite) and 1 (identical).
 * Values above 0.75 are typically considered a strong match.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;

  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
