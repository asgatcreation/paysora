import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';

import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BusinessesModule } from './businesses/businesses.module.js';
import { HealthModule } from './health/health.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { MailModule } from './mail/mail.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { validateEnv } from './config/env.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // One .env at the repository root, shared by every app.
      // import.meta.dirname rather than __dirname: this app is ESM.
      //
      // Under test the file is ignored entirely and configuration comes from
      // the environment alone. @nestjs/config lets a value parsed from the
      // file win over one already in process.env, which meant the integration
      // tests silently ran against the DATABASE_URL in a developer's .env —
      // their own working database — however carefully the harness set its
      // own. Tests must never be able to reach it.
      ...(process.env['NODE_ENV'] === 'test'
        ? { ignoreEnvFile: true }
        : { envFilePath: resolve(import.meta.dirname, '../../../.env') }),
      validate: validateEnv,
      cache: true,
    }),
    PrismaModule,
    MailModule,
    AuditModule,
    AuthModule,
    HealthModule,
    BusinessesModule,
    LedgerModule,
  ],
})
export class AppModule {}
