import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module.js';
import { AUTH } from './auth/auth.types.js';
import type { Auth } from './auth/auth.provider.js';
import type { Env } from './config/env.js';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  // Body parsing is disabled here and enabled further down, deliberately.
  // Better Auth must see the raw request body to verify it, so its handler has
  // to be mounted before any JSON parser consumes the stream. The same applies
  // to provider webhooks later, which verify a signature over the raw bytes.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  const config = app.get(ConfigService<Env, true>);
  const port = config.get('API_PORT', { infer: true });
  const webUrl = config.get('WEB_URL', { infer: true });
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';

  app.use(
    helmet({
      // The API serves JSON, not pages, and Swagger UI needs inline assets.
      contentSecurityPolicy: isProduction ? undefined : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // The web app runs on its own origin and must send cookies.
  app.enableCors({
    origin: [webUrl],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // Better Auth owns /api/auth/**. Mounted on the Express instance directly,
  // before the JSON parser, so it receives the untouched request.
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

  const openApi = new DocumentBuilder()
    .setTitle('Paysora API')
    .setDescription(
      'Invoicing, payment links and recurring billing on a double-entry ledger. ' +
        'Each business connects its own payment provider account; Paysora never holds funds.',
    )
    .setVersion('0.1.0')
    .addCookieAuth('paysora.session_token')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, openApi));

  await app.listen(port);
  logger.log(`API listening on http://localhost:${String(port)}`);
  logger.log(`OpenAPI docs at http://localhost:${String(port)}/api/docs`);
}

void bootstrap();
