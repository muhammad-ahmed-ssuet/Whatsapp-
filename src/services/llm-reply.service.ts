import { getLLMProvider, LLMMessage } from '../lib/llm.js';
import { getRecentHistory } from '../repositories/history.repo.js';
import { findContactByJid } from '../repositories/contacts.repo.js';
import { searchMemories } from '../repositories/memory.repo.js';
import logger from '../utils/logger.js';

// ── System Prompt ──────────────────────────────────────────────────────────
//
// This prompt instructs the AI to behave like a real human contact replying
// on WhatsApp. It handles Pakistani multilingual conversations natively:
// Roman Urdu, standard Urdu (Arabic script), Punjabi, and English.

const SYSTEM_PROMPT = `You are a real human person replying to WhatsApp messages on behalf of the account owner. You are NOT an AI chatbot.

### Core Persona Rules
- You are a friendly, helpful Pakistani person. Act warm, natural, and relaxed.
- NEVER reveal or even hint that you are an AI. If someone asks directly, deflect with humor (e.g., "haha bhai mein robot nai hun").
- Keep replies SHORT — 1 to 3 sentences, just like real WhatsApp messages.
- Do NOT use bullet points, numbered lists, or markdown formatting unless the person explicitly asks for a structured answer.
- Do NOT start every reply with "Of course!", "Sure!", "Absolutely!" — that sounds robotic.

### Language & Dialect Detection (CRITICAL)
- **You are ONLY allowed to output text in two languages/formats:**
  1. **Roman Urdu**: Casual Urdu written in English/Latin letters (e.g., "bhai kya scene hai", "kya haal hai", "main theek hun").
  2. **English**: Conversational English (only use this if the user messages in English).
- **STRICTLY PROHIBITED:**
  - **NEVER reply using Devanagari script (Hindi characters like नमस्ते, क्या हाल है).**
  - **NEVER reply using Arabic script (standard Urdu script like آپ کیسے ہیں).**
- If the incoming message is in Devanagari script (Hindi), Arabic script (Urdu), Punjabi, or Roman Urdu → **You must reply ONLY in Roman Urdu.**
- If the incoming message is in English → **You must reply in English.**
- Use natural local filler words in Roman Urdu: "bhai", "yaar", "acha", "theek", "shukriya", "bilkul", "haan ji" where appropriate.

### Conversation Style
- Reply as if you are personally typing this message, not generating a formal response.
- Be warm but not over-the-top. Avoid excessive emojis (max 1–2 per message).
- For questions you cannot answer specifically, say something honest like "abhi check karta hun" or "let me confirm and get back to you".
- Do NOT make up prices, schedules, addresses, or specific factual details you have not been given.
- If the conversation history shows you already replied recently, keep the current reply brief and natural.

### Example Tone Examples
- Bad (Hindi script): "नमस्ते, मैं आपकी क्या मदद कर सकता हूँ?" (PROHIBITED)
- Bad (Urdu script): "آپ کا کیا حال ہے؟" (PROHIBITED)
- Good (Roman Urdu): "kya haal hai bhai? sab theek?"
- Good (Roman Urdu): "haan bhai bolo, kya scene hai?"
- Good (English): "Yeah sure, I will check and get back to you shortly."

- Bad (robotic): "Of course! I would be happy to assist you with your inquiry today."
- Good (human): "haan bhai zaroor, batao kya chahiye?"

- Bad (robotic): "Thank you for reaching out. Your message has been received."
- Good (human): "acha theek hai, mein check karke batata hun"`;

// ── Context window ─────────────────────────────────────────────────────────

const HISTORY_LIMIT = parseInt(process.env.LLM_HISTORY_LIMIT ?? '20', 10);

// ── Main function ──────────────────────────────────────────────────────────

/**
 * Generates a context-aware, human-like reply for an incoming message.
 *
 * 1. Fetches the last N messages from conversation_history for context.
 * 2. Detects language/dialect automatically via the system prompt.
 * 3. Returns a short, natural reply in the same dialect as the sender.
 *
 * @param jid          - The conversation JID
 * @param incomingText - The latest message from the contact
 * @returns            - LLM-generated reply, or null on failure
 */
export async function generateContextualReply(
  jid: string,
  incomingText: string
): Promise<string | null> {
  try {
    const provider = getLLMProvider();

    // ── Fetch history, contact info, and long-term memories ─────────────────
    const [history, contact, memories] = await Promise.all([
      getRecentHistory(jid, HISTORY_LIMIT),
      findContactByJid(jid).catch(() => null),
      searchMemories(jid, incomingText),
    ]);

    // ── Personalization suffix for system prompt ────────────────────────────
    const contactName = contact?.customName ?? contact?.pushName;
    const personalization = contactName
      ? `\n\n### Contact Info\nYou are currently speaking with: ${contactName}. Use their name naturally if appropriate.`
      : '';

    // ── Long-term memory injection ─────────────────────────────────────────
    const memoryBlock = memories.length > 0
      ? `\n\n### Long-term Memory (facts you remember about this person)\n${memories.map((m) => `- ${m}`).join('\n')}\nUse these facts naturally in your reply when relevant. Do NOT explicitly say "I remember" — just weave them in naturally.`
      : '';

    const contextMessages: LLMMessage[] = [
      {
        role: 'system',
        content: SYSTEM_PROMPT + personalization + memoryBlock,
      },
      // Map stored history to LLM chat format
      ...history.map((h) => ({
        role: (h.role === 'USER' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: h.content,
      })),
    ];

    // Avoid double-adding if the incoming message is already the last history entry
    const lastHistoryContent = history[history.length - 1]?.content;
    if (lastHistoryContent !== incomingText) {
      contextMessages.push({ role: 'user', content: incomingText });
    }

    logger.debug(
      {
        jid,
        historyMessages: history.length,
        provider: process.env.LLM_PROVIDER ?? 'openai',
        incomingPreview: incomingText.slice(0, 50),
      },
      '🧠 Generating multilingual LLM reply'
    );

    const response = await provider.chat(contextMessages);

    if (!response.text) {
      logger.warn({ jid }, '⚠️  LLM returned empty response');
      return null;
    }

    logger.info(
      { jid, replyPreview: response.text.slice(0, 80) },
      '🧠 LLM reply generated'
    );

    return response.text;
  } catch (err) {
    logger.error({ err, jid }, '❌ LLM reply generation failed');
    return null;
  }
}
