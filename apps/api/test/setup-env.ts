/**
 * Runs before any test file is imported.
 *
 * This has to happen here rather than inside the harness: importing AppModule
 * evaluates `ConfigModule.forRoot(...)` at module scope, which reads and
 * validates the environment immediately. By the time a `beforeAll` runs, the
 * configuration has already been decided.
 */

const url = process.env['TEST_DATABASE_URL'];

if (!url) {
  throw new Error(
    'TEST_DATABASE_URL is not set. These tests create and delete rows, so they ' +
      'need a database of their own. vitest.config.ts supplies a local default.',
  );
}

// These tests delete rows. Pointing them at a database whose name does not end
// in _test is almost certainly a mistake, and the mistake would be someone's
// development data, so refuse rather than guess.
const databaseName = new URL(url).pathname.replace(/^\//, '');
if (!databaseName.endsWith('_test')) {
  throw new Error(
    `Refusing to run the integration tests against "${databaseName}": the ` +
      'database name must end in _test. Prepare one with: pnpm test:db',
  );
}

// NODE_ENV=test also makes the API ignore the repository's .env entirely, so
// a value in a developer's own file cannot override the line below.
process.env['NODE_ENV'] = 'test';
process.env['DATABASE_URL'] = url;
process.env['BETTER_AUTH_SECRET'] ??= 'test-secret-at-least-thirty-two-characters-long';
