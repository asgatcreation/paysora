import { Controller, Get, HttpStatus, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { Public } from '../auth/public.decorator.js';
import { CurrentBusiness } from '../auth/current-user.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { SessionGuard } from '../auth/session.guard.js';
import { LedgerService } from './ledger.service.js';

/** BigInt does not survive JSON.stringify, so amounts go out as strings. */
function serialiseAmounts<T extends object>(rows: readonly T[]): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'bigint' ? value.toString() : value,
      ]),
    ),
  );
}

@ApiTags('ledger')
@Controller()
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  /**
   * Invariants 1, 2 and 7 over the whole database.
   *
   * Public and unauthenticated on purpose: it is a host health check, and it
   * reveals no figures — only whether the books balance and, if they do not,
   * which entries to look at. Returns 503 when they do not, so an uptime
   * monitor treats a broken ledger as an outage, which is what it is.
   */
  @Public()
  @Get('health/ledger')
  @ApiOperation({ summary: 'Ledger invariants: do the books balance?' })
  async health(@Res() response: Response): Promise<void> {
    const result = await this.ledger.checkInvariants();
    response.status(result.healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json({
      status: result.healthy ? 'ok' : 'unbalanced',
      orphanEntries: result.orphanEntries,
      unbalancedEntries: serialiseAmounts(result.unbalancedEntries),
      unbalancedBusinesses: serialiseAmounts(result.unbalancedBusinesses),
    });
  }

  @Get('ledger/balances')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermission('ledger:view')
  @ApiOperation({ summary: 'Account balances for the active workspace.' })
  async balances(@CurrentBusiness() businessId: string) {
    return serialiseAmounts(await this.ledger.balances(businessId));
  }

  @Get('ledger/trial-balance')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermission('ledger:view')
  @ApiOperation({ summary: 'Total debits and credits per currency. They must match.' })
  async trialBalance(@CurrentBusiness() businessId: string) {
    const rows = await this.ledger.trialBalance(businessId);
    return serialiseAmounts(rows).map((row) => ({
      ...row,
      balanced: String(row.debits) === String(row.credits),
    }));
  }
}
