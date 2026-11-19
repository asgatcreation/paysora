import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * Vitest for the API.
 *
 * The SWC plugin is not optional here. Vitest transforms TypeScript with
 * esbuild, which does not emit `design:paramtypes` metadata, and NestJS
 * resolves constructor dependencies from exactly that metadata. Without SWC
 * every injected service arrives as `undefined`.
 */
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
    // Points the suite at its own database before AppModule is imported.
    setupFiles: ['./test/setup-env.ts'],
    env: {
      // The integration tests need a database of their own. This default
      // matches docker-compose.yml; CI sets TEST_DATABASE_URL instead. The
      // password here is the local container's and is already in
      // docker-compose.yml: it is not a secret.
      TEST_DATABASE_URL:
        process.env['TEST_DATABASE_URL'] ??
        'postgresql://paysora:paysora_local_dev@127.0.0.1:55434/paysora_test',
    },
    environment: 'node',
    // These tests boot the whole application against a real Postgres, so they
    // run one file at a time and are given room to start up.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
