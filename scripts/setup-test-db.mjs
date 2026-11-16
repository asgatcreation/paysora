#!/usr/bin/env node
/**
 * Prepares the database the integration tests run against.
 *
 * Creates it if it is missing, then applies every migration. Safe to run as
 * often as you like.
 *
 *   pnpm test:db
 *
 * TEST_DATABASE_URL overrides the local default, which matches
 * docker-compose.yml. CI sets it to its own Postgres service and skips the
 * creation step, since the service already has a database.
 *
 * The tests refuse to run against a database whose name does not end in
 * _test. So does this script: it creates and migrates, and getting that
 * pointed at someone's development data would be unpleasant.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const LOCAL_DEFAULT = 'postgresql://paysora:paysora_local_dev@127.0.0.1:55434/paysora_test';
const CONTAINER = 'paysora-postgres';

const testUrl = process.env.TEST_DATABASE_URL ?? LOCAL_DEFAULT;
const parsed = new URL(testUrl);
const databaseName = parsed.pathname.replace(/^\//, '');

if (!databaseName.endsWith('_test')) {
  console.error(`Refusing to touch "${databaseName}": the test database's name must end in _test.`);
  process.exit(1);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

console.log(`Preparing ${databaseName}…`);

/**
 * Creates the database through the local container.
 *
 * Done with docker rather than psql because psql is not usually on the PATH on
 * Windows. A missing container is not an error: a hosted Postgres, as in CI,
 * already has its database, and the migration step below is the one that has
 * to succeed either way.
 */
function createIfMissing() {
  const psql = (sql) =>
    execFileSync(
      'docker',
      ['exec', CONTAINER, 'psql', '-U', parsed.username, '-d', 'postgres', '-tAc', sql],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();

  try {
    if (psql(`SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`) === '1') {
      console.log(`  ${databaseName} already exists`);
      return;
    }
    psql(`CREATE DATABASE ${databaseName}`);
    console.log(`  created ${databaseName}`);
  } catch {
    console.log(`  no local ${CONTAINER} container; assuming the database already exists`);
  }
}

createIfMissing();

// pnpm is a .cmd shim on Windows, which Node will not spawn without a shell.
// The command is built as one string rather than passed as an argument array,
// so nothing is concatenated unescaped on our behalf.
const migrate = spawnSync('pnpm --filter @paysora/db exec prisma migrate deploy', {
  shell: true,
  stdio: 'inherit',
  cwd: repoRoot,
  env: { ...process.env, DATABASE_URL: testUrl, DIRECT_DATABASE_URL: testUrl },
});

if (migrate.status !== 0) {
  console.error('\nMigrations failed. Is the database running? (docker compose up -d)');
  process.exit(migrate.status ?? 1);
}

console.log(`\n${databaseName} is ready.`);
