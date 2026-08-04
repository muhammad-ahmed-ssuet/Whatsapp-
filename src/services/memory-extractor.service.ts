// ─────────────────────────────────────────────────────────────────────────────
// Memory Extractor Service
//
// After each bot reply, this service sends the latest exchange to the LLM
// and asks it to extract any important facts worth remembering long-term.
//
// Examples of facts it extracts:
//   - "User's name is Ahmed"
//   - "User runs a clothing business in Lahore"
//   - "User's budget for the order is Rs. 5000"
//   - "User prefers to be contacted in the evening"
// ─────────────────────────────────────────────────────────────────────────────

import { getLLMProvider } from '../lib/llm.js';
import { saveMemory } from '../repositories/memory.repo.js';
import logger from '../utils/logger.js';

const EXTRACTION_PROMPT = `You are a memory extraction system. You read a short WhatsApp conversation snippet and extract ONLY concrete, factual, and personally specific information worth remembering long-term about the user.

RULES:
- Extract facts like: names, locations, profession, budget, preferences, important dates, specific numbers, or explicit user requests.
- DO NOT extract generic conversation filler like "user said hello" or "user seems friendly".
- DO NOT extract bot's own replies.
- Return facts as a JSON array of short strings. Each string is ONE fact.
- If there are no meaningful facts, return an empty array: []
- Each fact should be standalone and self-explanatory, e.g.: "User's name is Subhan", "User wants to order 50 pieces", "User is based in Karachi"
- Maximum 3 facts per extraction to avoid noise.
- Return ONLY the JSON array, nothing else.

Example output:
["User's name is Ahmed", "User runs a clothing shop in Lahore", "User's typical order size is 200 pieces"]`;

/**
 * Extracts memorable facts from a conversation exchange and saves them.
 * Runs asynchronously in the background — does NOT block the reply pipeline.
 *
 * @param jid          - The WhatsApp conversation JID
 * @param userMessage  - What the user just said
 * @param botReply     - What the bot replied
 */
export async function extractAndSaveMemories(
  jid: string,
  userMessage: string,
  botReply: string
): Promise<void> {
  try {
    const provider = getLLMProvider();

    const conversationSnippet = `User said: "${userMessage}"\nBot replied: "${botReply}"`;

    const response = await provider.chat([
      { role: 'system', content: EXTRACTION_PROMPT },
      { role: 'user', content: conversationSnippet },
    ]);

    if (!response.text) return;

    // Parse the JSON array returned by the LLM
    let facts: string[] = [];
    try {
      // Strip markdown code blocks if LLM wrapped it
      const cleaned = response.text
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/gi, '')
        .trim();
      facts = JSON.parse(cleaned);
      if (!Array.isArray(facts)) facts = [];
    } catch {
      logger.debug({ raw: response.text }, '⚠️  Memory extractor returned non-JSON');
      return;
    }

    if (facts.length === 0) return;

    logger.info({ jid, facts }, '🧠 Extracted memories from conversation');

    // Save each fact in parallel
    await Promise.all(facts.map((fact) => saveMemory(jid, fact)));
  } catch (err) {
    // Never crash the main pipeline — memory extraction is best-effort
    logger.error({ err, jid }, '❌ Memory extraction failed');
  }
}
