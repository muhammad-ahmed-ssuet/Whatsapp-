import 'dotenv/config';
import prisma from '../src/lib/db.js';

const rules = await prisma.autoReplyRule.findMany({
  where: { isActive: true },
  select: { id: true, name: true, triggerValue: true, response: true },
  orderBy: { priority: 'desc' },
});

console.log(JSON.stringify(rules, null, 2));
process.exit(0);
