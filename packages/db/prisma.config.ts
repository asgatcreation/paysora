import { resolve } from 'node:path';

import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

/**
 * Prisma 7 moved connection URLs out of schema.prisma into this file.
 *
 * The single .env lives at the repository root, not in this package, so it is
 * loaded explicitly rather than relying on the current working directory.
 */
loadEnv({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });

/**
 * Migrations deliberately prefer DIRECT_DATABASE_URL, the non-pooled Neon
 * connection: schema changes need a real session, which a connection pooler
 * does not guarantee. The running apps use the pooled DATABASE_URL instead,
 * through the driver adapter in src/index.ts.
 *
 * This is resolved from process.env rather than Prisma's `env()` helper
 * because that helper throws when a variable is absent, which would make
 * `prisma generate` fail on a machine with no database configured yet. Code
 * generation needs no connection, so a missing URL is only an error for the
 * commands that actually connect — and those report it clearly themselves.
 */
const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  ...(url === undefined ? {} : { datasource: { url } }),
});
