import { PrismaClient } from '../generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import logger from '../utils/logger.js';

// ── Build the pg pool ──────────────────────────────────────────────────────
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);

// ── Singleton pattern ──────────────────────────────────────────────────────
// Prevents multiple PrismaClient instances during hot-reloads in dev (tsx watch).
const globalForPrisma = globalThis as unknown as {
  prisma: InstanceType<typeof PrismaClient> | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ adapter } as any);

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// ── Graceful shutdown ──────────────────────────────────────────────────────
async function disconnectPrisma(): Promise<void> {
  await (prisma as any).$disconnect?.();
  await pool.end();
  logger.info('🗄️  Prisma disconnected');
}

process.on('beforeExit', disconnectPrisma);

export default prisma;
