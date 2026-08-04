import { AutoReplyRule, TriggerType } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';

/**
 * Returns all active rules ordered by priority descending.
 * The rule engine in Phase 4 calls this to find a matching rule.
 */
export async function getActiveRules(): Promise<AutoReplyRule[]> {
  return prisma.autoReplyRule.findMany({
    where: { isActive: true },
    orderBy: { priority: 'desc' },
  });
}

/**
 * Creates a new auto-reply rule.
 */
export async function createRule(data: {
  name: string;
  triggerType: TriggerType;
  triggerValue: string;
  response: string;
  priority?: number;
}): Promise<AutoReplyRule> {
  return prisma.autoReplyRule.create({ data });
}

/**
 * Seeds default rules if none exist yet.
 * Called once on startup so the bot has something to work with immediately.
 */
export async function seedDefaultRules(): Promise<void> {
  const count = await prisma.autoReplyRule.count();
  if (count > 0) return;

  await prisma.autoReplyRule.createMany({
    data: [
      {
        name: 'Busy Reply',
        triggerType: 'KEYWORD',
        triggerValue: 'busy',
        response: "I'm currently busy and will get back to you shortly! 🙏",
        priority: 10,
      },
      {
        name: 'Hours Query',
        triggerType: 'KEYWORD',
        triggerValue: 'hours',
        response: 'We are open Monday–Saturday, 9 AM to 6 PM (PKT). 🕘',
        priority: 10,
      },
      {
        name: 'Hello Greeting',
        triggerType: 'KEYWORD',
        triggerValue: 'hello',
        response: 'Hi there! 👋 How can I help you today?',
        priority: 5,
      },
    ],
  });
}
