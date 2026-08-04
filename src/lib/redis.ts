import { ConnectionOptions } from 'bullmq';

// ── Parse REDIS_URL into BullMQ ConnectionOptions ──────────────────────────
// BullMQ bundles its own ioredis internally, so we pass connection options
// (not an ioredis instance) to avoid type conflicts between the two copies.

function getRedisOptions(): ConnectionOptions {
  const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

  try {
    const parsed = new URL(url);
    return {
      host:     parsed.hostname || 'localhost',
      port:     parsed.port ? parseInt(parsed.port) : 6379,
      password: parsed.password || undefined,
      db:       parsed.pathname ? parseInt(parsed.pathname.slice(1)) || 0 : 0,
      maxRetriesPerRequest: null,   // Required by BullMQ
      enableReadyCheck:     false,  // Required by BullMQ
    };
  } catch {
    // Fallback to localhost if URL parsing fails
    return {
      host: 'localhost',
      port: 6379,
      maxRetriesPerRequest: null,
      enableReadyCheck:     false,
    };
  }
}

// Export as a factory so Queue and Worker each get their own options object
export const getQueueConnection  = (): ConnectionOptions => getRedisOptions();
export const getWorkerConnection = (): ConnectionOptions => getRedisOptions();
