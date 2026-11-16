import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import helmet from 'helmet';

import { AUTH } from './auth/auth.types.js';
import type { Auth } from './auth/auth.provider.js';

/**
 * Everything that turns a bare Nest application into the Paysora API, short of
 * listening on a port.
 *
 * This lives apart from `main.ts` so the integration tests boot the *same*
 * application the server does — same guards, same route prefix, same body
 * parsing, same Better Auth mount point. A test suite configured differently
 * from production proves very little.
 */
export async function configureApp(
  app: NestExpressApplication,
  options: { webUrl: string; isProduction: boolean },
): Promise<void> {
  app.use(
    helmet({
      // The API serves JSON, not pages, and Swagger UI needs inline assets.
      contentSecurityPolicy: options.isProduction ? undefined : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // The web app runs on its own origin and must send cookies.
  app.enableCors({
    origin: [options.webUrl],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // Better Auth owns /api/auth/**. Mounted on the Express instance directly,
  // before the JSON parser, so it receives the untouched request: it verifies
  // the raw body. The same will apply to provider webhooks, which verify a
  // signature over the exact bytes received.
  const auth = app.get<Auth>(AUTH);
  const { toNodeHandler } = await import('better-auth/node');
  app.getHttpAdapter().getInstance().all('/api/auth/*splat', toNodeHandler(auth));

  // Everything else gets normal JSON parsing.
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.setGlobalPrefix('api', { exclude: ['health', 'health/ready'] });

  // No global ValidationPipe: that one needs class-validator and
  // class-transformer. Paysora validates with Zod instead, through
  // ZodValidationPipe and schemas shared with the web app, so a form and the
  // endpoint behind it cannot drift apart.
  app.enableShutdownHooks();
}
