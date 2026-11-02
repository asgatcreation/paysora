import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';
export { PrismaClient };

export interface CreateClientOptions {
  /** Pooled connection string. On Neon this is the `-pooler` host. */
  connectionString: string;
  /** Log queries. Useful locally, noisy in production. */
  logQueries?: boolean;
  /** Maximum pool size. Keep small: serverless hosts open many instances. */
  maxConnections?: number;
}

/**
 * Build a PrismaClient.
 *
 * Prisma 7 requires a driver adapter rather than reading a URL from the
 * schema. `@prisma/adapter-pg` is used rather than `@prisma/adapter-neon`
 * on purpose: it speaks plain Postgres over TCP, so the same code path runs
 * against local Postgres in development and in CI, and against Neon in
 * production, with only the connection string changing. There is no
 * Neon-only behaviour to discover late.
 */
export function createPrismaClient(options: CreateClientOptions): PrismaClient {
  const { connectionString, logQueries = false, maxConnections = 5 } = options;

  if (!connectionString) {
    throw new Error(
      'A database connection string is required. Set DATABASE_URL in your .env file.',
    );
  }

  const adapter = new PrismaPg({ connectionString, max: maxConnections });

  return new PrismaClient({
    adapter,
    log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}
