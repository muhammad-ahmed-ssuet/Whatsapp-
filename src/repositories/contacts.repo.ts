import { Contact } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import logger from '../utils/logger.js';

/**
 * Finds a contact by JID, or creates one if it doesn't exist yet.
 * Called every time we receive a message from an unknown contact.
 */
export async function upsertContact(
  jid: string,
  pushName?: string
): Promise<Contact> {
  const phone = jid.replace('@s.whatsapp.net', '').replace('@g.us', '');

  const contact = await prisma.contact.upsert({
    where: { jid },
    update: {
      // Update pushName only if WhatsApp provided one
      ...(pushName ? { pushName } : {}),
    },
    create: {
      jid,
      pushName,
      phone,
    },
  });

  logger.debug({ jid, contactId: contact.id }, '👤 Contact upserted');
  return contact;
}

/**
 * Returns a contact by JID, or null if not found.
 */
export async function findContactByJid(jid: string): Promise<Contact | null> {
  return prisma.contact.findUnique({ where: { jid } });
}

/**
 * Blocks a contact — the rule engine and LLM will skip blocked contacts.
 */
export async function blockContact(jid: string): Promise<Contact> {
  return prisma.contact.update({
    where: { jid },
    data: { isBlocked: true },
  });
}

/**
 * Returns all contacts, newest first.
 */
export async function listContacts(
  opts: { limit?: number; skip?: number } = {}
): Promise<Contact[]> {
  return prisma.contact.findMany({
    take: opts.limit ?? 50,
    skip: opts.skip ?? 0,
    orderBy: { createdAt: 'desc' },
  });
}
