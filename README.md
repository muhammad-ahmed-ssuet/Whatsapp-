# 🤖 WhatsApp Automation Bot

A self-healing, type-safe, production-ready WhatsApp Automation Bot built using **Node.js, TypeScript, Baileys, PostgreSQL, Prisma, BullMQ, and Redis**. Features rules-based auto-replies, missed call auto-text responses, a job-queue-based message scheduler, and a provider-agnostic LLM fallback layer.

---

## 🛠️ Tech Stack & Architecture

- **Core**: Node.js & TypeScript
- **WhatsApp Bridge**: `@whiskeysockets/baileys` (Web client socket protocol)
- **Database**: PostgreSQL (Prisma ORM)
- **Task Queue**: BullMQ & Redis (Reliable offline job scheduling)
- **Process Manager**: PM2 (For daemonizing and auto-restarting the process)
- **AI Engine**: Switchable between OpenAI (GPT-4o) and Anthropic (Claude)

---

## 🚀 Key Features

1. **Rule-Based Canned Responses**: Prioritized, case-insensitive keyword or regular expression matching with an in-memory TTL cache to offload DB queries.
2. **Admin Command Interface**: Control rules, list configurations, or cancel messages directly from WhatsApp by sending `!commands` from your registered admin number.
3. **Robust Message Scheduler**: Add future deliveries to a persistent queue; survives system reboots and bot offline times. Missed scheduled messages are automatically recovered on boot.
4. **Call Handling**: Auto-detects voice/video calls, auto-rejects them, sends a warning message, and logs missed call alerts into conversation history.
5. **Anti-Ban Protections**: Mimics human typing speed and triggers WhatsApp composing presence states dynamically based on reply lengths.
6. **Self-Healing Reconnection Loop**: Reconnects using exponential backoff (3s to 30s) and pauses background workers during offline states.

---

## ⚙️ Project Setup

### 1. Requirements
Ensure you have the following installed on your machine:
- Node.js (v18+)
- PostgreSQL 18
- Redis (Windows version or service running)

### 2. Installation
Clone the project, navigate to the directory, and install dependencies:
```bash
npm install
```

### 3. Environment Variables
Copy `.env.example` to `.env` and fill in your details:
```env
LOG_LEVEL=info
SESSION_DIR=./auth_sessions
TEST_JID=70657194885153@lid  # Set to your personal phone JID for admin control

# PostgreSQL url
DATABASE_URL="postgresql://postgres:Ahmed123@localhost:5432/whatsapp_bot"

# Redis url
REDIS_URL=redis://localhost:6379

# LLM Configs
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o
LLM_HISTORY_LIMIT=20

# Rejection messaging
AUTO_REJECT_CALLS=true
CALL_REJECT_MESSAGE="🚫 Voice/video calls not supported."
CALL_MISSED_MESSAGE="📞 Missed call notification."
HUMAN_LIKE_DELAY=true
```

### 4. Database Migration
Build the Prisma Client and migrate the tables to your PostgreSQL server:
```bash
npx prisma generate
npx prisma migrate dev --name init
```

---

## 🏁 How to Run

### Development Mode
```bash
npm run dev
```

### Production Deployment (using PM2)
```bash
# 1. Compile TypeScript to JavaScript
npm run build

# 2. Start PM2 process
pm2 start ecosystem.config.json

# 3. View Logs
pm2 logs whatsapp-bot
```

---

## 🛠️ WhatsApp Admin Commands

Admin commands must be sent from your registered `TEST_JID` to the bot.

| Command | Action | Example |
|---|---|---|
| `!help` | Displays help information and all manual/AI commands | `!help` |
| `!rules` | Lists all active rules saved in the database | `!rules` |
| `!add keyword <trigger> \| <reply>` | Creates a keyword-matching auto-reply rule | `!add keyword price \| $50` |
| `!add regex <pattern> \| <reply>` | Creates a regex-matching auto-reply rule | `!add regex (open\|hours) \| 9am-6pm` |
| `!delete <ruleId>` | Deactivates a rule | `!delete cmred...` |
| `!schedule <jid> <ISO_TIME> <msg>` | Schedules an offline message delivery | `!schedule 70657194885153@lid 2026-07-10T14:30 Hello!` |
| `!cancel <messageId>` | Cancels a scheduled message job | `!cancel cmres...` |
