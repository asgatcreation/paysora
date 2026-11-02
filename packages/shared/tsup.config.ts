import { defineConfig } from 'tsup';

/**
 * Dual build: ESM for the Next.js app, CommonJS for the NestJS API and worker.
 * NestJS relies on CommonJS and decorator metadata, so an ESM-only shared
 * package would force awkward interop at every import.
 */
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.js' }),
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2023',
  treeshake: true,
});
