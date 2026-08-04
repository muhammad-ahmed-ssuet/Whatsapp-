# 📄 Walkthrough Review Document

This document provides a comprehensive review of the features implemented in your WhatsApp Bot codebase.

---

## 💾 1. Database Architecture (Prisma Schema)

The database schema underpins the bot's features:

- **`contacts`**: Holds WhatsApp JIDs, push names, custom overrides, and block/admin flags.
- **`conversation_history`**: Tracks chronological logs of incoming and outgoing texts. Used to provide context to the LLM.
- **`auto_reply_rules`**: Stores canned replies matched by trigger keywords, regex, or catch-all types.
- **`scheduled_messages`**: Logs pending, sent, or cancelled messages linked to BullMQ jobs.

---

## 🔗 2. Connection Pipeline (`src/bot.ts` & `src/whatsapp/connection.ts`)

- **Pure Factory**: [connection.ts](file:///e:/WHATSAPP/src/whatsapp/connection.ts) initializes the Baileys client, loads auth credentials from `auth_sessions/`, and renders the QR code.
- **Connection Manager**: [bot.ts](file:///e:/WHATSAPP/src/bot.ts) wraps the factory in a self-healing reconnect loop. 
  - **Offline State Control**: Automatically shuts down BullMQ workers when connection is lost, and starts them on connection reconnect.
  - **Job Recovery**: Runs the offline recovery script on boot to check the database for scheduled messages that fell due while the bot was offline, re-queuing them immediately.
  - **Exponential Backoff**: Reconnects on close events with backoff delays doubling each time (3s, 6s, 12s, 24s, up to 30s) to prevent hammering servers.

---

## ⚙️ 3. Rules Engine (`src/services/rule-engine.service.ts`)

- **In-Memory Cache**: Loads all active rules from the database and caches them for **5 minutes** to prevent repetitive DB queries. Caches are immediately invalidated (`refreshCache`) when an admin runs an `!add` or `!delete` command.
- **Trigger Types**:
  - **KEYWORD**: Case-insensitive substring matching.
  - **REGEX**: Safe regex evaluation caught inside try/catch blocks.
  - **ANY**: Catch-all default rule.

---

## 📅 4. Message Scheduler (`src/queues/` & `src/workers/`)

- **Job Queue**: Utilizes BullMQ with separate Redis connection options for queues and workers.
- **API Orchestration**: `scheduleSend()` creates a database log, calculates the ms delay, pushes the job to Redis, and saves the `bullJobId` to the DB for cancellation support.
- **Reliability Features**: Includes automatic exponential backoff retries (3 attempts, 5s delay) to re-deliver texts if a connection drops mid-send.

---

## 🔒 5. Security & Admin Gates (`src/services/admin-commands.service.ts`)

- **Admin Filters**: Auto-approves any message marked `fromMe: true` or checking the sender's LID JID phone number against the configured `TEST_JID`.
- **Self-Chat Bypass**: Skips `fromMe` filters in `events.ts` only if the message is a command starting with `!` in the self-chat JID, letting you type commands directly to yourself.
- **Logs Warning**: Prints warning logs showing unauthorized JIDs when they attempt `!commands` so you can copy/paste their JID into the `.env` file.

---

## 📞 6. Call Handling (`src/whatsapp/calls.ts`)

- **Incoming Calls (`offer`)**: Auto-rejects incoming calls, logs them to database history, and sends a warning text reply explaining calls are not accepted.
- **Missed Calls (`timeout`)**: Automatically sends a missed call follow-up text.
