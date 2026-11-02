import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.js' }),
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2023',
  // The generated Prisma client stays external: it is large, and bundling it
  // would break its runtime file lookups.
  external: ['@prisma/client', '@prisma/adapter-pg', 'pg'],
});
