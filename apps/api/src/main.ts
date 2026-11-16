import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import type { Env } from './config/env.js';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  // Body parsing is disabled here and enabled inside configureApp, after the
  // Better Auth handler is mounted. See the comment there.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  const config = app.get(ConfigService<Env, true>);
  const port = config.get('API_PORT', { infer: true });

  await configureApp(app, {
    webUrl: config.get('WEB_URL', { infer: true }),
    isProduction: config.get('NODE_ENV', { infer: true }) === 'production',
  });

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
