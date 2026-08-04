import prisma from '../src/lib/db.js';

const RULE_ID = 'cmredbc990007xcs621devi8i';

const rule = await prisma.autoReplyRule.findUnique({
  where: { id: RULE_ID },
  select: { id: true, name: true, triggerValue: true, isActive: true },
});

if (!rule) {
  console.log('❌ Rule not found — may already be deleted.');
  process.exit(0);
}

console.log(`Found rule: "${rule.name}" | trigger: "${rule.triggerValue}" | active: ${rule.isActive}`);

await prisma.autoReplyRule.update({
  where: { id: RULE_ID },
  data: { isActive: false },
});

console.log('✅ Rule deactivated successfully.');
process.exit(0);
