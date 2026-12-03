import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { JournalSourceType, Prisma } from '@paysora/db';

import { PrismaService } from '../prisma/prisma.service.js';
import { ACCOUNT, seedChartOfAccounts, type AccountCode } from './chart-of-accounts.js';

/** One side of an entry, before account codes are resolved to ids. */
export interface PostingLine {
  /** Chart-of-accounts code, e.g. ACCOUNT.accountsReceivable. */
  account: AccountCode;
  direction: 'DEBIT' | 'CREDIT';
  /** Integer minor units, strictly positive. Direction carries the sign. */
  amount: bigint;
  currency: string;
  clientId?: string;
  invoiceId?: string;
}

export interface PostEntryInput {
  businessId: string;
  description: string;
  sourceType: JournalSourceType;
  sourceId: string;
  /**
   * Derived from the cause, e.g. `payment:{id}:captured`. Posting the same
   * key twice is not an error: the first entry is returned unchanged.
   */
  idempotencyKey: string;
  occurredAt?: Date;
  createdBy?: string;
  /**
   * Set only by `reverseEntry`. It has to be supplied at insert time: the
   * table is append-only, so there is no later UPDATE in which to add it.
   */
  reversesEntryId?: string;
  lines: readonly PostingLine[];
}

export interface AccountBalance {
  code: string;
  currency: string;
  debits: bigint;
  credits: bigint;
  /** Signed in the account's normal direction. */
  balance: bigint;
}

export interface TrialBalanceRow {
  currency: string;
  debits: bigint;
  credits: bigint;
}

/**
 * How many times to retry a transaction that lost a serialization race.
 *
 * Twenty simultaneous deliveries of one webhook is a real scenario, and at
 * SERIALIZABLE most of them will conflict, so this has to be generous.
 */
const SERIALIZATION_RETRIES = 12;

/**
 * Postgres serialization_failure and deadlock_detected, plus the Prisma
 * error codes that wrap them. P2034 is the one that matters in practice:
 * Prisma reports a write conflict under its own code rather than passing the
 * SQLSTATE through, so matching only on 40001 silently never retries.
 */
const RETRYABLE_SQL_STATES = new Set(['40001', '40P01']);
const RETRYABLE_PRISMA_CODES = new Set(['P2034', 'P2028']);

function isRetryable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    if (RETRYABLE_SQL_STATES.has(code) || RETRYABLE_PRISMA_CODES.has(code)) return true;
  }
  const message = error instanceof Error ? error.message : '';
  return /40001|40P01|could not serialize|write conflict|deadlock/i.test(message);
}

/** Jittered backoff, so retrying writers do not all collide again at once. */
function backoff(attempt: number): Promise<void> {
  const ceiling = Math.min(20 * 2 ** (attempt - 1), 250);
  return new Promise((resolve) => setTimeout(resolve, Math.random() * ceiling));
}

@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Creates the chart of accounts for a business. Safe to call repeatedly. */
  async seedAccounts(businessId: string, tx?: Prisma.TransactionClient): Promise<number> {
    if (tx) return seedChartOfAccounts(tx, businessId);
    return this.prisma.client.$transaction((inner) => seedChartOfAccounts(inner, businessId));
  }

  /**
   * Posts one balanced journal entry.
   *
   * Runs at SERIALIZABLE and retries on serialization failure, because the
   * entry number is `max + 1` and two concurrent webhooks for the same
   * invoice would otherwise race for it. Returning the existing entry when
   * the idempotency key is already present is what makes webhook replay
   * harmless — twenty deliveries of one event produce one entry.
   *
   * The database has the final say on whether the entry balances: the
   * deferred constraint trigger fires at COMMIT. The check here exists only
   * to fail with a message that names the caller's mistake.
   */
  async postEntry(
    input: PostEntryInput,
  ): Promise<{ id: string; entryNumber: number; replayed: boolean }> {
    this.assertBalanced(input);

    for (let attempt = 1; attempt <= SERIALIZATION_RETRIES; attempt += 1) {
      try {
        return await this.prisma.client.$transaction(
          async (tx) => {
            const existing = await tx.journalEntry.findUnique({
              where: {
                businessId_idempotencyKey: {
                  businessId: input.businessId,
                  idempotencyKey: input.idempotencyKey,
                },
              },
              select: { id: true, entryNumber: true },
            });
            if (existing) return { ...existing, replayed: true };

            const accounts = await tx.ledgerAccount.findMany({
              where: {
                businessId: input.businessId,
                code: { in: [...new Set(input.lines.map((line) => line.account))] },
              },
              select: { id: true, code: true },
            });
            const idByCode = new Map(accounts.map((account) => [account.code, account.id]));

            const missing = input.lines
              .map((line) => line.account)
              .filter((code) => !idByCode.has(code));
            if (missing.length > 0) {
              throw new NotFoundException(
                `Business ${input.businessId} has no ledger account(s) ${[...new Set(missing)].join(', ')}. Seed the chart of accounts first.`,
              );
            }

            const last = await tx.journalEntry.findFirst({
              where: { businessId: input.businessId },
              orderBy: { entryNumber: 'desc' },
              select: { entryNumber: true },
            });

            const entry = await tx.journalEntry.create({
              data: {
                businessId: input.businessId,
                entryNumber: (last?.entryNumber ?? 0) + 1,
                description: input.description,
                occurredAt: input.occurredAt ?? new Date(),
                sourceType: input.sourceType,
                sourceId: input.sourceId,
                idempotencyKey: input.idempotencyKey,
                createdBy: input.createdBy ?? null,
                reversesEntryId: input.reversesEntryId ?? null,
                lines: {
                  create: input.lines.map((line, index) => ({
                    accountId: idByCode.get(line.account) as string,
                    direction: line.direction,
                    amount: line.amount,
                    currency: line.currency,
                    clientId: line.clientId ?? null,
                    invoiceId: line.invoiceId ?? null,
                    position: index + 1,
                  })),
                },
              },
              select: { id: true, entryNumber: true },
            });

            return { ...entry, replayed: false };
          },
          { isolationLevel: 'Serializable' },
        );
      } catch (error) {
        // A concurrent poster may have inserted the same idempotency key
        // between our read and our write. That is a successful replay, not a
        // failure, so fall through and let the next attempt find it.
        if (attempt < SERIALIZATION_RETRIES && (isRetryable(error) || isUniqueViolation(error))) {
          this.logger.debug(
            `postEntry retry ${attempt}/${SERIALIZATION_RETRIES} for ${input.idempotencyKey}`,
          );
          await backoff(attempt);
          continue;
        }
        throw error;
      }
    }

    throw new BadRequestException(
      `Could not post ${input.idempotencyKey} after ${SERIALIZATION_RETRIES} attempts.`,
    );
  }

  /**
   * Reverses an entry by posting its mirror image, with every debit and
   * credit swapped. The original is never touched: the mistake stays
   * visible, which is the whole point of a ledger.
   */
  async reverseEntry(
    entryId: string,
    options: { description?: string; createdBy?: string } = {},
  ): Promise<{ id: string; entryNumber: number; replayed: boolean }> {
    const original = await this.prisma.client.journalEntry.findUnique({
      where: { id: entryId },
      include: { lines: { include: { account: true }, orderBy: { position: 'asc' } } },
    });
    if (!original) throw new NotFoundException(`Journal entry ${entryId} not found.`);

    return this.postEntry({
      businessId: original.businessId,
      description: options.description ?? `Reversal of J-${original.entryNumber}`,
      sourceType: original.sourceType,
      sourceId: original.sourceId,
      // Reversing the same entry twice is a no-op rather than a second
      // reversal, which would silently double the correction.
      idempotencyKey: `reverse:${original.id}`,
      occurredAt: new Date(),
      createdBy: options.createdBy,
      reversesEntryId: original.id,
      lines: original.lines.map((line) => ({
        account: line.account.code as AccountCode,
        direction: line.direction === 'DEBIT' ? ('CREDIT' as const) : ('DEBIT' as const),
        amount: line.amount,
        currency: line.currency,
        clientId: line.clientId ?? undefined,
        invoiceId: line.invoiceId ?? undefined,
      })),
    });
  }

  /** Balances for one business, from the materialized view. */
  async balances(businessId: string): Promise<AccountBalance[]> {
    await this.refreshBalances();
    const rows = await this.prisma.client.$queryRaw<
      { code: string; currency: string; debits: bigint; credits: bigint; balance: bigint }[]
    >`
      SELECT code, currency, debits, credits, balance
      FROM ledger_account_balances
      WHERE business_id = ${businessId}
      ORDER BY code, currency
    `;
    return rows;
  }

  /**
   * The same figures computed directly from journal_lines, bypassing the
   * materialized view. Invariant tests assert the two agree, so a stale
   * refresh can never quietly misreport a balance.
   */
  async balancesLive(businessId: string): Promise<AccountBalance[]> {
    return this.prisma.client.$queryRaw<AccountBalance[]>`
      SELECT
        a.code,
        l.currency,
        SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE 0 END)::BIGINT AS debits,
        SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END)::BIGINT AS credits,
        (CASE WHEN a.normal_balance = 'DEBIT'
           THEN SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE -l.amount END)
           ELSE SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE -l.amount END)
         END)::BIGINT AS balance
      FROM journal_lines l
      JOIN ledger_accounts a ON a.id = l.account_id
      WHERE a.business_id = ${businessId}
      GROUP BY a.code, l.currency, a.normal_balance
      ORDER BY a.code, l.currency
    `;
  }

  async refreshBalances(): Promise<void> {
    // CONCURRENTLY needs the unique index created in the migration, and lets
    // readers keep using the view while it rebuilds.
    await this.prisma.client
      .$executeRawUnsafe('REFRESH MATERIALIZED VIEW CONCURRENTLY ledger_account_balances')
      .catch(() =>
        // CONCURRENTLY fails on a view that has never been populated.
        this.prisma.client.$executeRawUnsafe('REFRESH MATERIALIZED VIEW ledger_account_balances'),
      );
  }

  /**
   * Invariant 2: across the whole ledger, for every business and currency,
   * total debits equal total credits.
   */
  async trialBalance(businessId: string): Promise<TrialBalanceRow[]> {
    return this.prisma.client.$queryRaw<TrialBalanceRow[]>`
      SELECT
        l.currency,
        SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE 0 END)::BIGINT AS debits,
        SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END)::BIGINT AS credits
      FROM journal_lines l
      JOIN ledger_accounts a ON a.id = l.account_id
      WHERE a.business_id = ${businessId}
      GROUP BY l.currency
      ORDER BY l.currency
    `;
  }

  /**
   * Invariants 1, 2 and 7 over the entire database, for `/health/ledger`.
   * Returns the offenders rather than a boolean, because "the books are
   * wrong" is only actionable if it says where.
   */
  async checkInvariants(): Promise<{
    healthy: boolean;
    unbalancedEntries: { entryId: string; currency: string; debits: bigint; credits: bigint }[];
    unbalancedBusinesses: {
      businessId: string;
      currency: string;
      debits: bigint;
      credits: bigint;
    }[];
    orphanEntries: number;
  }> {
    const unbalancedEntries = await this.prisma.client.$queryRaw<
      { entryId: string; currency: string; debits: bigint; credits: bigint }[]
    >`
      SELECT
        entry_id AS "entryId",
        currency,
        SUM(CASE WHEN direction = 'DEBIT'  THEN amount ELSE 0 END)::BIGINT AS debits,
        SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END)::BIGINT AS credits
      FROM journal_lines
      GROUP BY entry_id, currency
      HAVING SUM(CASE WHEN direction = 'DEBIT'  THEN amount ELSE 0 END)
          <> SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END)
      LIMIT 20
    `;

    const unbalancedBusinesses = await this.prisma.client.$queryRaw<
      { businessId: string; currency: string; debits: bigint; credits: bigint }[]
    >`
      SELECT
        a.business_id AS "businessId",
        l.currency,
        SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE 0 END)::BIGINT AS debits,
        SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END)::BIGINT AS credits
      FROM journal_lines l
      JOIN ledger_accounts a ON a.id = l.account_id
      GROUP BY a.business_id, l.currency
      HAVING SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE 0 END)
          <> SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END)
      LIMIT 20
    `;

    const [orphans] = await this.prisma.client.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::BIGINT AS count
      FROM journal_entries e
      LEFT JOIN journal_lines l ON l.entry_id = e.id
      WHERE l.id IS NULL
    `;
    const orphanEntries = Number(orphans?.count ?? 0n);

    return {
      healthy:
        unbalancedEntries.length === 0 && unbalancedBusinesses.length === 0 && orphanEntries === 0,
      unbalancedEntries,
      unbalancedBusinesses,
      orphanEntries,
    };
  }

  /** Fails loudly on a caller mistake, before the database has to. */
  private assertBalanced(input: PostEntryInput): void {
    if (input.lines.length < 2) {
      throw new BadRequestException(
        `A journal entry needs at least two lines; ${input.idempotencyKey} has ${input.lines.length}.`,
      );
    }

    const totals = new Map<string, { debits: bigint; credits: bigint }>();
    for (const line of input.lines) {
      if (line.amount <= 0n) {
        throw new BadRequestException(
          `Line amounts must be positive; ${input.idempotencyKey} has ${line.amount} on ${line.account}. Direction carries the sign.`,
        );
      }
      if (!/^[A-Z]{3}$/.test(line.currency)) {
        throw new BadRequestException(
          `Currency must be a three-letter ISO code; got "${line.currency}".`,
        );
      }
      const totalsForCurrency = totals.get(line.currency) ?? { debits: 0n, credits: 0n };
      if (line.direction === 'DEBIT') totalsForCurrency.debits += line.amount;
      else totalsForCurrency.credits += line.amount;
      totals.set(line.currency, totalsForCurrency);
    }

    for (const [currency, { debits, credits }] of totals) {
      if (debits !== credits) {
        throw new BadRequestException(
          `${input.idempotencyKey} does not balance in ${currency}: debits ${debits}, credits ${credits}.`,
        );
      }
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'P2002' || code === '23505';
}

export { ACCOUNT };
