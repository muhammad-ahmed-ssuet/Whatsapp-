import { WASocket } from '@whiskeysockets/baileys';
import { getLLMProvider, LLMTool, LLMMessage } from '../lib/llm.js';
import { scheduleSend, cancelSend } from './scheduler.service.js';
import { createRule } from '../repositories/rules.repo.js';
import { getActiveRules } from '../repositories/rules.repo.js';
import { refreshCache } from './rule-engine.service.js';
import { sendTextMessage } from '../whatsapp/sender.js';
import logger from '../utils/logger.js';

// ── Tool definitions (function calling schema) ─────────────────────────────

const COMMAND_TOOLS: LLMTool[] = [
  {
    name: 'schedule_message',
    description:
      'Schedule a WhatsApp message to be sent to a contact at a future time. ' +
      'Use this when the user wants to send a message later, tomorrow, at a specific time, etc.',
    parameters: {
      type: 'object',
      properties: {
        jid: {
          type: 'string',
          description:
            'WhatsApp JID of the recipient, e.g. "923001234567@s.whatsapp.net". ' +
            'If only a phone number is given, append @s.whatsapp.net.',
        },
        message: {
          type: 'string',
          description: 'The exact message text to send.',
        },
        send_at: {
          type: 'string',
          description:
            'ISO 8601 datetime string of when to send the message, e.g. "2025-01-10T09:00:00". ' +
            'Resolve relative times (tomorrow, in 2 hours) using the current time.',
        },
      },
      required: ['jid', 'message', 'send_at'],
    },
  },
  {
    name: 'add_reply_rule',
    description:
      'Add a new auto-reply rule. Use this when the user wants to create a keyword trigger, ' +
      'regex pattern, or catch-all automatic response.',
    parameters: {
      type: 'object',
      properties: {
        trigger_type: {
          type: 'string',
          enum: ['KEYWORD', 'REGEX', 'ANY'],
          description: 'KEYWORD for simple word match, REGEX for pattern, ANY for catch-all.',
        },
        trigger_value: {
          type: 'string',
          description: 'The keyword or regex pattern. Use "*" for ANY type.',
        },
        response: {
          type: 'string',
          description: 'The message to send when this rule is triggered.',
        },
        name: {
          type: 'string',
          description: 'A short human-readable name for this rule.',
        },
      },
      required: ['trigger_type', 'trigger_value', 'response', 'name'],
    },
  },
  {
    name: 'list_rules',
    description: 'List all currently active auto-reply rules.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'cancel_scheduled_message',
    description: 'Cancel a previously scheduled message by its ID.',
    parameters: {
      type: 'object',
      properties: {
        message_id: {
          type: 'string',
          description: 'The scheduled message ID returned when the message was created.',
        },
      },
      required: ['message_id'],
    },
  },
  {
    name: 'no_action',
    description:
      'Use this when the input is not a bot command — it is just a regular conversation ' +
      'or the intent is unclear.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Brief explanation of why no action was taken.' },
      },
    },
  },
];

// ── System prompt for command parsing ──────────────────────────────────────

function buildCommandSystemPrompt(): string {
  const now = new Date().toISOString();
  return (
    `You are a WhatsApp bot command parser. The current time is: ${now}\n\n` +
    `Your job is to extract structured commands from natural language instructions.\n` +
    `Always call exactly ONE tool based on what the user wants to do.\n` +
    `If the message is not a command, call the no_action tool.\n` +
    `When resolving relative times like "tomorrow at 9am" or "in 2 hours", ` +
    `compute the exact ISO datetime based on the current time above.`
  );
}

// ── Main parser function ───────────────────────────────────────────────────

/**
 * Parses a natural language command and executes the appropriate action.
 * Uses LLM function/tool calling to extract intent and parameters.
 *
 * Examples:
 *   "Remind me to call Ahmed tomorrow at 10am"
 *   "Add a rule: if someone says price, reply with our pricing info"
 *   "Show me all the rules"
 *   "Cancel message abc123"
 *
 * @param sock    - Baileys socket (for sending the confirmation reply)
 * @param fromJid - Admin JID to reply to
 * @param text    - The natural language command text
 */
export async function parseAndExecuteCommand(
  sock: WASocket,
  fromJid: string,
  text: string
): Promise<void> {
  const provider = getLLMProvider();

  const messages: LLMMessage[] = [
    { role: 'system', content: buildCommandSystemPrompt() },
    { role: 'user',   content: text },
  ];

  logger.info({ text: text.slice(0, 80) }, '🤖 Parsing natural language command...');

  const response = await provider.chat(messages, COMMAND_TOOLS);

  if (response.toolCalls.length === 0) {
    await sendTextMessage(sock, fromJid, "🤷 I couldn't understand that command. Try `!help` for available commands.");
    return;
  }

  const { toolName, args } = response.toolCalls[0];

  logger.info({ toolName, args }, '🔧 Tool called by LLM');

  let replyText = '';

  switch (toolName) {

    case 'schedule_message': {
      const { jid, message, send_at } = args as {
        jid: string; message: string; send_at: string;
      };
      const scheduledAt = new Date(send_at);
      const recordId = await scheduleSend(jid, message, scheduledAt);
      replyText =
        `📅 *Message scheduled!*\n` +
        `To: \`${jid}\`\n` +
        `At: ${scheduledAt.toLocaleString()}\n` +
        `Message: "${message}"\n` +
        `ID: \`${recordId}\``;
      break;
    }

    case 'add_reply_rule': {
      const { trigger_type, trigger_value, response: ruleResponse, name } = args as {
        trigger_type: 'KEYWORD' | 'REGEX' | 'ANY';
        trigger_value: string;
        response: string;
        name: string;
      };
      const rule = await createRule({
        name,
        triggerType: trigger_type,
        triggerValue: trigger_value,
        response: ruleResponse,
      });
      refreshCache();
      replyText =
        `✅ *Rule created!*\n` +
        `Name: ${rule.name}\n` +
        `Type: ${trigger_type}\n` +
        `Trigger: \`${trigger_value}\`\n` +
        `ID: \`${rule.id}\``;
      break;
    }

    case 'list_rules': {
      const rules = await getActiveRules();
      if (rules.length === 0) {
        replyText = '📭 No active rules found.';
      } else {
        const lines = rules.map(
          (r, i) =>
            `*${i + 1}. ${r.name}* (${r.triggerType})\n` +
            `   \`${r.triggerValue}\` → ${r.response.slice(0, 50)}${r.response.length > 50 ? '…' : ''}`
        );
        replyText = `📋 *Active Rules (${rules.length}):*\n\n${lines.join('\n\n')}`;
      }
      break;
    }

    case 'cancel_scheduled_message': {
      const { message_id } = args as { message_id: string };
      await cancelSend(message_id);
      replyText = `🗑️ Scheduled message \`${message_id}\` cancelled.`;
      break;
    }

    case 'no_action': {
      // Not a command — return null so caller can treat it as regular text
      logger.debug({ text }, '⏩ LLM determined no command action needed');
      return;
    }

    default:
      replyText = `❓ Unknown tool: ${toolName}`;
  }

  if (replyText) {
    await sendTextMessage(sock, fromJid, replyText);
  }
}
