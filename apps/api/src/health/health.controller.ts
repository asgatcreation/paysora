import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness: the process is up and serving.' })
  live(): { status: string; service: string } {
    return { status: 'ok', service: 'paysora-api' };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness: dependencies reachable. Used by the host health check.' })
  async ready(@Res() response: Response): Promise<void> {
    const checks: Record<string, 'ok' | 'failing'> = {};

    try {
      await this.prisma.ping();
      checks.database = 'ok';
    } catch {
      checks.database = 'failing';
    }

    const healthy = Object.values(checks).every((value) => value === 'ok');
    response
      .status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE)
      .json({ status: healthy ? 'ok' : 'degraded', checks });
  }
}
