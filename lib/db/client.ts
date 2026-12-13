import { PrismaClient } from '@prisma/client';

/**
 * The one Prisma client, and the switch that decides whether history exists.
 *
 * History is optional. With no DATABASE_URL (or no SESSION_SECRET) the app has
 * to behave exactly as it did before persistence existed: audits and chat keep
 * working, and every caller here treats `null` as "history is off" rather than
 * as an error.
 */

export function historyConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.SESSION_SECRET);
}

type PrismaGlobal = typeof globalThis & { __aacPrisma?: PrismaClient };

/**
 * Serverless-friendly singleton. A warm lambda reuses the client (and its
 * connection pool) instead of opening a new pool per request, which is what
 * exhausts a small Postgres connection limit on Vercel.
 *
 * Nothing connects here: the client is only built once both env vars are set,
 * and the first query is what actually opens a connection.
 */
export function getPrismaClient(): PrismaClient | null {
  if (!historyConfigured()) return null;

  const scope = globalThis as PrismaGlobal;
  if (!scope.__aacPrisma) {
    scope.__aacPrisma = new PrismaClient();
  }
  return scope.__aacPrisma;
}

/** Tests only: forget the cached client so a changed env is picked up. */
export function resetPrismaClientForTests(): void {
  const scope = globalThis as PrismaGlobal;
  delete scope.__aacPrisma;
}
