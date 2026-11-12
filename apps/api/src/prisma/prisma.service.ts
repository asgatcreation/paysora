import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPrismaClient, type PrismaClient } from '@paysora/db';

import type { Env } from '../config/env.js';

/**
 * The database connection, wrapped so Nest owns its lifecycle.
 *
 * Exposes the generated Prisma client through `client` rather than extending
 * PrismaClient: Prisma 7 constructs the client with a driver adapter, which
 * does not fit the subclass-and-call-super pattern that used to be idiomatic.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly client: PrismaClient;

  constructor(config: ConfigService<Env, true>) {
    this.client = createPrismaClient({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      logQueries: config.get('NODE_ENV', { infer: true }) === 'development',
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
    this.logger.log('Database disconnected');
  }

  /** Used by the health check: cheapest possible round trip. */
  async ping(): Promise<boolean> {
    await this.client.$queryRaw`SELECT 1`;
    return true;
  }
}
