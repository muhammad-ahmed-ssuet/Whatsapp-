# 🚀 Blueprint: Upgrading Your WhatsApp Bot to an "Extreme Human-Like" Level

This document details the blueprint for transforming your current bot into an advanced, human-sounding AI assistant.

---

## 🎨 Core Objectives of a "Human-Like" Bot

1. **Perfect Multilingual Communication**: Respond natively in Urdu (Roman or Arabic script), English, Punjabi, or any mixed variant (e.g. "Hinglish" / "Urdish") using context-aware dialect translation.
2. **Natural Messaging Cadence**: Add typing delays, grammatical mistakes, and immediate corrections (e.g., sending a text, then sending a correction text starting with `*`).
3. **Persistent Semantic Memory**: Remember past conversations over months, referencing past context (e.g. *"Ah, last week you mentioned your budget was $500..."*).
4. **Voice Message Transcription & Synthesis**: Transcribe incoming voice notes, determine intent, and reply with natural-sounding synthesized audio.

---

## 📅 The 4-Phase Upgrade Roadmap

```
 PHASE 1: Human Cadence & LLM tuning
   • Add typing delays based on text length
   • Custom prompts for regional languages (Urdu, Hinglish)
                     │
                     ▼
 PHASE 2: Semantic Memory (Vector Search)
   • pgvector database setup
   • Retrieve memories based on intent (semantic history)
                     │
                     ▼
 PHASE 3: Voice Note Support (Speech-to-Text & TTS)
   • OpenAI Whisper for speech-to-text
   • ElevenLabs / PlayHT for human voice reply
                     │
                     ▼
 PHASE 4: Workflow Integrations
   • Google Calendar booking, Sheet syncing, Stripe checkout
```

---

### 🎨 Phase 1: Tuning LLM Prompts & Human Cadence

#### A. Outbound Message Typo Simulation
Humans make typing errors and correct them. We can introduce occasional typos and follow them up with correction messages:
```typescript
// 1. TYPO CHANCE: 5% of messages have a typo
const shouldTypo = Math.random() < 0.05;
if (shouldTypo) {
  const typoText = introduceTypo(text);
  await sock.sendMessage(jid, { text: typoText });
  await sleep(1500); // Wait 1.5s
  await sock.sendMessage(jid, { text: `*${text}` }); // Send correction
}
```

#### B. Multilingual LLM Prompts (Urdu, Punjabi, Roman script)
Update your `SYSTEM_PROMPT` in `src/services/llm-reply.service.ts` to instruct the AI on local language styling:
```
System Prompt:
- Detect the caller's dialect. If they write in Roman Urdu ("kesy ho", "kya chal rha"), reply in natural Roman Urdu.
- If they write in Punjabi, use friendly Punjabi formatting.
- Speak in a relaxed, friendly Pakistani conversational tone. Use words like "bhai", "shukriya", "acha" naturally.
- NEVER sound like a template. Avoid bulleted lists unless requested.
```

---

### 🧠 Phase 2: Semantic Memory Layer (Vector DB)

Currently, the bot only sees the last 20 messages. To remember things over weeks, you need **Semantic Memory**:

1. **Install `pgvector`**: Run `CREATE EXTENSION vector;` on your PostgreSQL database.
2. **Create a Memory Table**:
   ```prisma
   model Memory {
     id        String  @id @default(uuid())
     jid       String
     text      String
     embedding Unsupported("vector(1536)") // Store vector embeddings
     createdAt DateTime @default(now())
   }
   ```
3. **Flow**:
   - Every time a user says something important (e.g., *"My budget is $500"*), call the OpenAI Embeddings API to convert the sentence into a 1536-dimensional array of numbers and save it in the database.
   - When they ask a question, convert their question to an embedding, perform a similarity search in PostgreSQL, and inject the matching memories directly into the LLM system prompt!

---

### 🎙️ Phase 3: Voice Note Transcription & Voice Synthesis

Bots that only reply with text are easily identified. Supporting voice notes makes the interaction feel like you're talking to a real contact:

1. **Receive Audio Notes**:
   - Detect audio files in the message upsert.
   - Use `downloadMediaMessage` from Baileys to download the `.ogg` file.
   - Convert the audio using `ffmpeg` to `.mp3` format.
2. **Transcribe**:
   - Pass the file to OpenAI Whisper API to get the text transcript (handles Urdu and Punjabi speech).
3. **Synthesize Response**:
   - Run the text transcript through the LLM.
   - Take the LLM text output and send it to **ElevenLabs API** (using a custom trained voice clone of your own voice).
   - Send the resulting audio file back to the user as a voice message.

---

### 🔗 Phase 4: Active Workflow Integrations

Connect your bot to external services to handle complex tasks:

- **Calendar Bookings**: Match intent like *"schedule a call"* and use function calling to query Google Calendar API, returning free slots.
- **Leads Sheet**: Automatically push leads details to Google Sheets for customer tracking.
- **Stripe Payments**: Generate Stripe invoice links automatically when rules or LLM detect a purchase intent.
