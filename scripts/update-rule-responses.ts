import 'dotenv/config';
import prisma from '../src/lib/db.js';

const updates = [
  {
    id: 'cmrec10ec0000gss65x04qmyb',
    name: 'Busy Reply',
    response: 'bhai abhi thoda busy hun, thodi der mein baat karte hain 🙏',
  },
  {
    id: 'cmrec10ec0001gss6aik32v4j',
    name: 'Hours Query',
    response: 'bhai hum Monday se Saturday, subah 9 baje se shaam 6 baje tak available hain (PKT) 🕘',
  },
  {
    id: 'cmrec10ec0002gss6ewborurr',
    name: 'Hello Greeting',
    response: 'haan bhai, salam! kya scene hai? kuch kaam tha? 👋',
  },
  {
    id: 'cmred2ttd000bsgs6x08yfjyy',
    name: 'KEYWORD: kesy ho',
    response: 'bhai bilkul theek! tu suna, kya haal hai? 😄',
  },
];

for (const u of updates) {
  await prisma.autoReplyRule.update({
    where: { id: u.id },
    data: { response: u.response },
  });
  console.log(`✅ Updated: ${u.name}`);
}

console.log('\n✅ All rules updated to Roman Urdu successfully!');
process.exit(0);
