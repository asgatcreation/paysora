import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';

import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BusinessesModule } from './businesses/businesses.module.js';
import { HealthModule } from './health/health.module.js';
import { MailModule } from './mail/mail.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { validateEnv } from './config/env.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // One .env at the repository root, shared by every app.
      // import.meta.dirname rather than __dirname: this app is ESM.
      envFilePath: resolve(import.meta.dirname, '../../../.env'),
      validate: validateEnv,
      cache: true,
    }),
    PrismaModule,
    MailModule,
    AuditModule,
    AuthModule,
    HealthModule,
    BusinessesModule,
  ],
})
export class AppModule {}
