import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

/**
 * Paysora keeps one .env at the repository root, shared by the web app, the
 * API and the worker. Next only looks in its own directory, so load the root
 * file here before the configuration below reads it.
 */
loadEnv({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });

const apiUrl = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3101';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // The monorepo's shared package is TypeScript source, not a built bundle.
  transpilePackages: ['@paysora/shared'],

  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
  },

  typedRoutes: true,

  // A money application has no business being framed by another site, and
  // should not leak the pages a customer visited to third parties.
  //
  // Next requires this to return a promise, but there is nothing to await, so
  // it resolves one directly rather than being a pointless async function.
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]),
};

export default nextConfig;
