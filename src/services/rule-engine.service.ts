import { AutoReplyRule } from '../generated/prisma/client.js';
import { getActiveRules } from '../repositories/rules.repo.js';
import logger from '../utils/logger.js';

// ── Types ──────────────────────────────────────────────────────────────────

export interface RuleMatch {
  rule: AutoReplyRule;
  response: string;
}

// ── In-memory rule cache ───────────────────────────────────────────────────
// Rules are loaded from DB once and cached. Call refreshCache() after any
// rule CRUD operation to keep the cache in sync.

let cachedRules: AutoReplyRule[] = [];
let cacheLoadedAt: Date | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000; // Refresh every 5 minutes

export async function getRules(): Promise<AutoReplyRule[]> {
  const now = Date.now();
  const stale = !cacheLoadedAt || now - cacheLoadedAt.getTime() > CACHE_TTL_MS;

  if (stale) {
    cachedRules = await getActiveRules();
    cacheLoadedAt = new Date();
    logger.debug({ count: cachedRules.length }, '🔄 Rule cache refreshed');
  }

  return cachedRules;
}

export function refreshCache(): void {
  cacheLoadedAt = null; // Force reload on next call
}

// ── Core matching logic ────────────────────────────────────────────────────

/**
 * Builds a word-boundary aware regex for a keyword.
 *
 * For ASCII-only keywords (e.g. "Hi", "hello") we use \b word boundaries
 * so that "Hi" does NOT match inside "bhi", "this", "khushi" etc.
 *
 * For keywords containing non-ASCII characters (Urdu / Roman Urdu words
 * that use characters outside a-z), we fall back to a simple
 * case-insensitive includes() check since \b doesn't work reliably with
 * Unicode scripts.
 */
function buildKeywordMatcher(keyword: string): (text: string) => boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Detect if keyword is pure ASCII letters/digits
  const isAscii = /^[\w\s]+$/.test(keyword);

  if (isAscii) {
    // Use word boundaries — prevents "hi" matching inside "bhi"
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    return (text) => regex.test(text);
  } else {
    // Unicode / mixed script — fall back to case-insensitive includes
    const lower = keyword.toLowerCase();
    return (text) => text.toLowerCase().includes(lower);
  }
}

/**
 * Evaluates an incoming message text against all active rules.
 * Returns the first matching rule (highest priority first), or null.
 *
 * Match types:
 *  KEYWORD — word-boundary aware case-insensitive match (no substring false positives)
 *  REGEX   — full regex test against the message
 *  ANY     — always matches (catch-all / fallback rule)
 */
export async function matchRule(
  incomingText: string
): Promise<RuleMatch | null> {
  const rules = await getRules();
  const text = incomingText.trim();

  for (const rule of rules) {
    let matched = false;

    switch (rule.triggerType) {
      case 'KEYWORD': {
        const matchFn = buildKeywordMatcher(rule.triggerValue);
        matched = matchFn(text);
        break;
      }

      case 'REGEX': {
        try {
          const regex = new RegExp(rule.triggerValue, 'i');
          matched = regex.test(incomingText);
        } catch (err) {
          logger.warn(
            { ruleId: rule.id, pattern: rule.triggerValue },
            '⚠️  Invalid regex in rule — skipping'
          );
        }
        break;
      }

      case 'ANY': {
        matched = true;
        break;
      }
    }

    if (matched) {
      logger.debug(
        { ruleId: rule.id, ruleName: rule.name, type: rule.triggerType },
        '✅ Rule matched'
      );
      return { rule, response: rule.response };
    }
  }

  return null; // No rule matched — escalate to LLM in Phase 5
}
