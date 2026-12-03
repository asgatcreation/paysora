import fc from 'fast-check';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ACCOUNT } from '../src/ledger/chart-of-accounts.js';
import { LedgerService, type PostingLine } from '../src/ledger/ledger.service.js';
import {
  cleanUp,
  json,
  startHarness,
  type BusinessRow,
  type Harness,
  type TestActor,
} from './harness.js';

/**
 * The ledger, against a real Postgres.
 *
 * Two kinds of test here, and the distinction matters. The worked examples
 * assert exact kobo figures from docs/03-ledger-design.md, so a change in
 * posting rules has to be deliberate. The property tests generate hundreds of
 * random event sequences and assert the invariants survive all of them --
 * that is what proves the ledger is correct, rather than correct on the cases
 * I happened to think of.
 *
 * Amounts are written as naira * 100 so they can be read against the doc.
 */

let h: Harness;
let ledger: LedgerService;
const userIds: string[] = [];
const businessIds: string[] = [];

/** Naira to kobo, as a bigint. Keeps the fixtures readable. */
const kobo = (naira: number): bigint => BigInt(Math.round(naira * 100));

function api() {
  return request(h.server);
}

async function person(name: string): Promise<TestActor> {
  const actor = await h.signIn(name);
  userIds.push(actor.userId);
  return actor;
}

/** A workspace with its chart of accounts, created through the real endpoint. */
async function workspace(name: string): Promise<{ id: string; owner: TestActor }> {
  const owner = await person(`${name} Owner`);
  const response = await api()
    .post('/api/businesses')
    .set(owner.headers)
    .send({ name, type: 'FREELANCER', defaultCurrency: 'NGN' })
    .expect(201);
  const business = json<BusinessRow>(response);
  businessIds.push(business.id);
  return { id: business.id, owner };
}

/** Balance of one account code, signed in its normal direction. */
async function balanceOf(businessId: string, code: string, currency = 'NGN'): Promise<bigint> {
  const rows = await ledger.balancesLive(businessId);
  const row = rows.find((r) => r.code === code && r.currency === currency);
  return row ? BigInt(row.balance) : 0n;
}

let counter = 0;
/** Unique idempotency keys, so examples do not collide with each other. */
const key = (label: string): string => `test:${label}:${(counter += 1)}`;

/** The money events the property test generates. Amounts are raw kobo. */
type LedgerEvent =
  | { kind: 'invoice'; net: number }
  | { kind: 'payment'; amount: number; fee: number }
  | { kind: 'overpayment'; amount: number; excess: number }
  | { kind: 'refund'; amount: number }
  | { kind: 'writeOff'; amount: number }
  | { kind: 'settlement'; amount: number }
  | { kind: 'wht'; amount: number };

/**
 * The posting rules under test, one per event kind.
 *
 * Deliberately written as the rules a real service would use, so that the
 * property test exercises posting shapes rather than a contrivance that
 * balances by construction. Each returns, so the switch is exhaustive and
 * TypeScript proves no event kind was forgotten.
 */
function linesFor(item: LedgerEvent): PostingLine[] {
  switch (item.kind) {
    case 'invoice': {
      // VAT at 7.5%, floored. The receivable is the sum of its parts rather
      // than a separately rounded total, which is what keeps the rounding
      // remainder from unbalancing the entry.
      const vat = Math.floor((item.net * 750) / 10_000);
      return [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: BigInt(item.net + vat),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.revenue,
          direction: 'CREDIT',
          amount: BigInt(item.net),
          currency: 'NGN',
        },
        // On a tiny invoice 7.5% floors to zero, and a zero-amount line is
        // rejected by CHECK (amount > 0). The property test found this; the
        // rule is that a line worth nothing is not posted at all, rather
        // than posted as zero.
        ...(vat > 0
          ? [
              {
                account: ACCOUNT.vatPayable,
                direction: 'CREDIT' as const,
                amount: BigInt(vat),
                currency: 'NGN',
              },
            ]
          : []),
      ];
    }
    case 'payment': {
      // The fee can never exceed the payment, and a zero fee must not
      // produce a zero-amount line: CHECK (amount > 0) would reject it.
      const fee = Math.min(item.fee, Math.max(item.amount - 1, 0));
      const net = item.amount - fee;
      return [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: BigInt(net),
          currency: 'NGN',
        },
        ...(fee > 0
          ? [
              {
                account: ACCOUNT.providerFees,
                direction: 'DEBIT' as const,
                amount: BigInt(fee),
                currency: 'NGN',
              },
            ]
          : []),
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
      ];
    }
    case 'overpayment':
      return [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: BigInt(item.amount + item.excess),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.customerCredits,
          direction: 'CREDIT',
          amount: BigInt(item.excess),
          currency: 'NGN',
        },
      ];
    case 'refund':
      return [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.providerClearing,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
      ];
    case 'writeOff':
      return [
        {
          account: ACCOUNT.badDebt,
          direction: 'DEBIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
      ];
    case 'settlement':
      return [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: BigInt(item.amount), currency: 'NGN' },
        {
          account: ACCOUNT.providerClearing,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
      ];
    case 'wht':
      return [
        {
          account: ACCOUNT.whtReceivable,
          direction: 'DEBIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: BigInt(item.amount),
          currency: 'NGN',
        },
      ];
  }
}

beforeAll(async () => {
  h = await startHarness();
  ledger = h.app.get(LedgerService);
});

afterAll(async () => {
  if (!h) return;
  await cleanUp(h.prisma, { userIds, businessIds });
  await h.close();
});

// ---------------------------------------------------------------------------
// The chart of accounts
// ---------------------------------------------------------------------------

describe('chart of accounts', () => {
  it('is created with the workspace, so the first invoice has somewhere to post', async () => {
    const { id } = await workspace('Chart Co');

    const accounts = await h.prisma.client.ledgerAccount.findMany({
      where: { businessId: id },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, type: true, normalBalance: true },
    });

    expect(accounts).toHaveLength(15);
    // The one most invoicing tools get wrong, and the reason WHT works.
    expect(accounts).toEqual(
      expect.arrayContaining([
        { code: '1300', name: 'WHT Receivable', type: 'ASSET', normalBalance: 'DEBIT' },
      ]),
    );
  });

  it('seeds idempotently, so a backfill can be re-run safely', async () => {
    const { id } = await workspace('Idempotent Chart Co');
    const added = await ledger.seedAccounts(id);
    expect(added).toBe(0);
    expect(await h.prisma.client.ledgerAccount.count({ where: { businessId: id } })).toBe(15);
  });
});

// ---------------------------------------------------------------------------
// Worked examples. Figures are from docs/03-ledger-design.md section 4.
// ---------------------------------------------------------------------------

describe('example A - simple invoice paid by card', () => {
  it('leaves revenue, VAT and fees exactly as the design document says', async () => {
    const { id } = await workspace('Example A Co');

    // A1. Invoice issued: 250,000 + 7.5% VAT = 268,750.
    await ledger.postEntry({
      businessId: id,
      description: 'Invoice INV-1 issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-a',
      idempotencyKey: key('a1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(250_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(18_750), currency: 'NGN' },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(kobo(268_750));

    // A2. Paid by card. 1.5% + 100 = 4,131.25, above the 2,000 cap, so 2,000.
    await ledger.postEntry({
      businessId: id,
      description: 'Card payment captured',
      sourceType: 'PAYMENT',
      sourceId: 'pay-a',
      idempotencyKey: key('a2'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(266_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(2_000), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
      ],
    });

    // The invoice is paid: receivable is flat zero, not approximately zero.
    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(0n);

    // A3. Settled to the bank, T+1.
    await ledger.postEntry({
      businessId: id,
      description: 'Settlement to bank',
      sourceType: 'SETTLEMENT',
      sourceId: 'set-a',
      idempotencyKey: key('a3'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(266_750), currency: 'NGN' },
        {
          account: ACCOUNT.providerClearing,
          direction: 'CREDIT',
          amount: kobo(266_750),
          currency: 'NGN',
        },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.bank)).toBe(kobo(266_750));
    expect(await balanceOf(id, ACCOUNT.providerClearing)).toBe(0n);
    expect(await balanceOf(id, ACCOUNT.revenue)).toBe(kobo(250_000));
    expect(await balanceOf(id, ACCOUNT.vatPayable)).toBe(kobo(18_750));
    expect(await balanceOf(id, ACCOUNT.providerFees)).toBe(kobo(2_000));

    const trial = await ledger.trialBalance(id);
    expect(trial).toHaveLength(1);
    expect(BigInt(trial[0]!.debits)).toBe(BigInt(trial[0]!.credits));
  });
});

describe('example B - B2B invoice with withholding tax', () => {
  it('posts WHT to a receivable asset, not to a discount or a fee', async () => {
    const { id } = await workspace('Example B Co');

    await ledger.postEntry({
      businessId: id,
      description: 'Invoice INV-2 issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-b',
      idempotencyKey: key('b1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(250_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(18_750), currency: 'NGN' },
      ],
    });

    // B2. The client pays 256,250, having withheld 5% of the 250,000 fee.
    await ledger.postEntry({
      businessId: id,
      description: 'Bank transfer received, net of WHT',
      sourceType: 'PAYMENT',
      sourceId: 'pay-b',
      idempotencyKey: key('b2'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(254_250),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(2_000), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(256_250),
          currency: 'NGN',
        },
      ],
    });

    // B3. The withheld 12,500 is a tax credit the business still owns.
    await ledger.postEntry({
      businessId: id,
      description: 'WHT credit note recorded',
      sourceType: 'CREDIT_NOTE',
      sourceId: 'wht-b',
      idempotencyKey: key('b3'),
      lines: [
        {
          account: ACCOUNT.whtReceivable,
          direction: 'DEBIT',
          amount: kobo(12_500),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(12_500),
          currency: 'NGN',
        },
      ],
    });

    // Fully settled: 268,750 - 256,250 - 12,500 = 0.
    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(0n);
    // Revenue is still the whole fee. The designer has not lost the 12,500.
    expect(await balanceOf(id, ACCOUNT.revenue)).toBe(kobo(250_000));
    expect(await balanceOf(id, ACCOUNT.whtReceivable)).toBe(kobo(12_500));
  });
});

describe('example C - overpayment', () => {
  it('makes the excess a visible liability rather than absorbing it into revenue', async () => {
    const { id } = await workspace('Example C Co');

    await ledger.postEntry({
      businessId: id,
      description: 'Invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-c',
      idempotencyKey: key('c1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(107_500),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(100_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(7_500), currency: 'NGN' },
      ],
    });

    await ledger.postEntry({
      businessId: id,
      description: 'Client transferred 110,000 against a 107,500 invoice',
      sourceType: 'PAYMENT',
      sourceId: 'pay-c',
      idempotencyKey: key('c2'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(108_000),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(2_000), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(107_500),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.customerCredits,
          direction: 'CREDIT',
          amount: kobo(2_500),
          currency: 'NGN',
        },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(0n);
    expect(await balanceOf(id, ACCOUNT.customerCredits)).toBe(kobo(2_500));
    expect(await balanceOf(id, ACCOUNT.revenue)).toBe(kobo(100_000));
  });
});

describe('example D - underpayment', () => {
  it('leaves the remainder outstanding', async () => {
    const { id } = await workspace('Example D Co');

    await ledger.postEntry({
      businessId: id,
      description: 'Invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-d',
      idempotencyKey: key('d1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(107_500),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(100_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(7_500), currency: 'NGN' },
      ],
    });

    // Fee here is 1.5% of 50,000 = 750, + 100 = 850: below the cap.
    await ledger.postEntry({
      businessId: id,
      description: 'Part payment of 50,000',
      sourceType: 'PAYMENT',
      sourceId: 'pay-d',
      idempotencyKey: key('d2'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(49_150),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(850), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(50_000),
          currency: 'NGN',
        },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(kobo(57_500));
  });
});

describe('example E - credit note and refund', () => {
  it('reduces revenue and VAT, and keeps the provider fee as a real expense', async () => {
    const { id } = await workspace('Example E Co');

    // Start from example A's position.
    await ledger.postEntry({
      businessId: id,
      description: 'Invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-e',
      idempotencyKey: key('e0a'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(250_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(18_750), currency: 'NGN' },
      ],
    });
    await ledger.postEntry({
      businessId: id,
      description: 'Card payment captured',
      sourceType: 'PAYMENT',
      sourceId: 'pay-e',
      idempotencyKey: key('e0b'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(266_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(2_000), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
      ],
    });

    // E1. Credit note for 50,000 + 3,750 VAT.
    await ledger.postEntry({
      businessId: id,
      description: 'Credit note issued',
      sourceType: 'CREDIT_NOTE',
      sourceId: 'cn-e',
      idempotencyKey: key('e1'),
      lines: [
        { account: ACCOUNT.revenue, direction: 'DEBIT', amount: kobo(50_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'DEBIT', amount: kobo(3_750), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(53_750),
          currency: 'NGN',
        },
      ],
    });

    // Receivable is negative: the business owes the client.
    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(-kobo(53_750));

    // E2. Refund paid out through the provider.
    await ledger.postEntry({
      businessId: id,
      description: 'Refund paid',
      sourceType: 'REFUND',
      sourceId: 'ref-e',
      idempotencyKey: key('e2'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(53_750),
          currency: 'NGN',
        },
        {
          account: ACCOUNT.providerClearing,
          direction: 'CREDIT',
          amount: kobo(53_750),
          currency: 'NGN',
        },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(0n);
    expect(await balanceOf(id, ACCOUNT.revenue)).toBe(kobo(200_000));
    expect(await balanceOf(id, ACCOUNT.vatPayable)).toBe(kobo(15_000));
    // The fee is not refunded. That is what actually happens in reality.
    expect(await balanceOf(id, ACCOUNT.providerFees)).toBe(kobo(2_000));
  });
});

describe('example F - write-off', () => {
  it('books the loss as bad debt and leaves revenue as earned', async () => {
    const { id } = await workspace('Example F Co');

    await ledger.postEntry({
      businessId: id,
      description: 'Invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-f',
      idempotencyKey: key('f1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(107_500),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(100_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(7_500), currency: 'NGN' },
      ],
    });

    await ledger.postEntry({
      businessId: id,
      description: 'Written off as uncollectable',
      sourceType: 'WRITE_OFF',
      sourceId: 'inv-f',
      idempotencyKey: key('f2'),
      lines: [
        { account: ACCOUNT.badDebt, direction: 'DEBIT', amount: kobo(107_500), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(107_500),
          currency: 'NGN',
        },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable)).toBe(0n);
    expect(await balanceOf(id, ACCOUNT.badDebt)).toBe(kobo(107_500));
    // Not deleted, not reduced: the income was genuinely earned.
    expect(await balanceOf(id, ACCOUNT.revenue)).toBe(kobo(100_000));
  });
});

describe('example G - correcting a mistake', () => {
  it('reverses rather than edits, leaving three entries and full history', async () => {
    const { id } = await workspace('Example G Co');

    // The mistake: the fee was posted as 200 instead of 2,000.
    const wrong = await ledger.postEntry({
      businessId: id,
      description: 'Card payment captured (fee wrong)',
      sourceType: 'PAYMENT',
      sourceId: 'pay-g',
      idempotencyKey: key('g1'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(268_550),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(200), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
      ],
    });

    const reversal = await ledger.reverseEntry(wrong.id);

    // G2. The entry as it should have been.
    await ledger.postEntry({
      businessId: id,
      description: 'Card payment captured (corrected)',
      sourceType: 'PAYMENT',
      sourceId: 'pay-g',
      idempotencyKey: key('g2'),
      lines: [
        {
          account: ACCOUNT.providerClearing,
          direction: 'DEBIT',
          amount: kobo(266_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.providerFees, direction: 'DEBIT', amount: kobo(2_000), currency: 'NGN' },
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'CREDIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
      ],
    });

    // Net effect is the corrected figures.
    expect(await balanceOf(id, ACCOUNT.providerFees)).toBe(kobo(2_000));
    expect(await balanceOf(id, ACCOUNT.providerClearing)).toBe(kobo(266_750));

    // Three entries, and the original is still there to be audited.
    const entries = await h.prisma.client.journalEntry.findMany({
      where: { businessId: id },
      orderBy: { entryNumber: 'asc' },
      select: { id: true, reversesEntryId: true },
    });
    expect(entries).toHaveLength(3);
    expect(entries.find((e) => e.id === reversal.id)?.reversesEntryId).toBe(wrong.id);
  });

  it('will not reverse the same entry twice', async () => {
    const { id } = await workspace('Double Reversal Co');
    const entry = await ledger.postEntry({
      businessId: id,
      description: 'Something to reverse',
      sourceType: 'ADJUSTMENT',
      sourceId: 'adj-1',
      idempotencyKey: key('dr'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(1_000), currency: 'NGN' },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(1_000), currency: 'NGN' },
      ],
    });

    const first = await ledger.reverseEntry(entry.id);
    const second = await ledger.reverseEntry(entry.id);

    expect(second.id).toBe(first.id);
    expect(second.replayed).toBe(true);
    // Not doubled: bank is back to zero, not negative.
    expect(await balanceOf(id, ACCOUNT.bank)).toBe(0n);
  });
});

describe('example H - foreign currency', () => {
  it('balances each currency independently and never mixes them', async () => {
    const { id } = await workspace('Example H Co');

    // $1,000.00 = 100,000 cents.
    await ledger.postEntry({
      businessId: id,
      description: 'USD invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-h',
      idempotencyKey: key('h1'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: 100_000n,
          currency: 'USD',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: 100_000n, currency: 'USD' },
      ],
    });

    // The FX movement is a separate NGN-denominated entry.
    await ledger.postEntry({
      businessId: id,
      description: 'FX gain on settlement',
      sourceType: 'FX_REVALUATION',
      sourceId: 'inv-h',
      idempotencyKey: key('h2'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(20_000), currency: 'NGN' },
        { account: ACCOUNT.fxGain, direction: 'CREDIT', amount: kobo(20_000), currency: 'NGN' },
      ],
    });

    expect(await balanceOf(id, ACCOUNT.accountsReceivable, 'USD')).toBe(100_000n);
    expect(await balanceOf(id, ACCOUNT.fxGain, 'NGN')).toBe(kobo(20_000));

    // Each currency balances on its own.
    const trial = await ledger.trialBalance(id);
    expect(trial).toHaveLength(2);
    for (const row of trial) {
      expect(BigInt(row.debits)).toBe(BigInt(row.credits));
    }
  });

  it('rejects an entry that balances only when currencies are added together', async () => {
    const { id } = await workspace('Mixed Currency Co');

    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Nonsense across currencies',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-mix',
        idempotencyKey: key('mix'),
        lines: [
          { account: ACCOUNT.bank, direction: 'DEBIT', amount: 1_000n, currency: 'USD' },
          { account: ACCOUNT.revenue, direction: 'CREDIT', amount: 1_000n, currency: 'NGN' },
        ],
      }),
    ).rejects.toThrow(/does not balance in/);
  });
});

// ---------------------------------------------------------------------------
// Invariant 5: immutability. Enforced by Postgres, so tested against Postgres.
// ---------------------------------------------------------------------------

describe('invariant 5 - the ledger is append-only', () => {
  it('raises a database error on UPDATE of a journal line', async () => {
    const { id } = await workspace('Immutable Lines Co');
    const entry = await ledger.postEntry({
      businessId: id,
      description: 'Entry to attack',
      sourceType: 'ADJUSTMENT',
      sourceId: 'adj-im',
      idempotencyKey: key('im1'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(5_000), currency: 'NGN' },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(5_000), currency: 'NGN' },
      ],
    });

    await expect(
      h.prisma.client.$executeRawUnsafe(
        `UPDATE journal_lines SET amount = 1 WHERE entry_id = '${entry.id}'`,
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('raises a database error on DELETE of a journal line', async () => {
    const { id } = await workspace('Undeletable Lines Co');
    const entry = await ledger.postEntry({
      businessId: id,
      description: 'Entry to delete',
      sourceType: 'ADJUSTMENT',
      sourceId: 'adj-del',
      idempotencyKey: key('im2'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(5_000), currency: 'NGN' },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(5_000), currency: 'NGN' },
      ],
    });

    await expect(
      h.prisma.client.$executeRawUnsafe(`DELETE FROM journal_lines WHERE entry_id = '${entry.id}'`),
    ).rejects.toThrow(/append-only/);
  });

  it('raises a database error on UPDATE of an entry', async () => {
    const { id } = await workspace('Immutable Entries Co');
    const entry = await ledger.postEntry({
      businessId: id,
      description: 'Original description',
      sourceType: 'ADJUSTMENT',
      sourceId: 'adj-desc',
      idempotencyKey: key('im3'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(100), currency: 'NGN' },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(100), currency: 'NGN' },
      ],
    });

    await expect(
      h.prisma.client.$executeRawUnsafe(
        `UPDATE journal_entries SET description = 'tampered' WHERE id = '${entry.id}'`,
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('rejects a negative amount at the database, not just in the service', async () => {
    const { id } = await workspace('Negative Amount Co');
    const account = await h.prisma.client.ledgerAccount.findFirstOrThrow({
      where: { businessId: id, code: ACCOUNT.bank },
    });
    const entry = await ledger.postEntry({
      businessId: id,
      description: 'Host entry',
      sourceType: 'ADJUSTMENT',
      sourceId: 'adj-neg',
      idempotencyKey: key('neg'),
      lines: [
        { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(100), currency: 'NGN' },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(100), currency: 'NGN' },
      ],
    });

    await expect(
      h.prisma.client.$executeRawUnsafe(
        `INSERT INTO journal_lines (id, entry_id, account_id, direction, amount, currency, position)
         VALUES (uuidv7(), '${entry.id}', '${account.id}', 'DEBIT', -500, 'NGN', 99)`,
      ),
    ).rejects.toThrow(/journal_lines_amount_positive/);
  });
});

// ---------------------------------------------------------------------------
// Invariant 6: idempotency.
// ---------------------------------------------------------------------------

describe('invariant 6 - idempotency', () => {
  it('produces one entry no matter how many times a webhook is replayed', async () => {
    const { id } = await workspace('Replay Co');
    const idempotencyKey = key('replay');

    const lines: PostingLine[] = [
      {
        account: ACCOUNT.providerClearing,
        direction: 'DEBIT',
        amount: kobo(50_000),
        currency: 'NGN',
      },
      {
        account: ACCOUNT.accountsReceivable,
        direction: 'CREDIT',
        amount: kobo(50_000),
        currency: 'NGN',
      },
    ];

    const results = [];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      results.push(
        await ledger.postEntry({
          businessId: id,
          description: 'Payment captured',
          sourceType: 'PAYMENT',
          sourceId: 'pay-replay',
          idempotencyKey,
          lines,
        }),
      );
    }

    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.filter((r) => r.replayed)).toHaveLength(19);
    expect(await h.prisma.client.journalEntry.count({ where: { businessId: id } })).toBe(1);
    // The figure is the single amount, not twenty times it.
    expect(await balanceOf(id, ACCOUNT.providerClearing)).toBe(kobo(50_000));
  });

  it('survives twenty simultaneous deliveries of the same event', async () => {
    const { id } = await workspace('Concurrent Replay Co');
    const idempotencyKey = key('concurrent');

    const post = () =>
      ledger.postEntry({
        businessId: id,
        description: 'Payment captured',
        sourceType: 'PAYMENT',
        sourceId: 'pay-concurrent',
        idempotencyKey,
        lines: [
          {
            account: ACCOUNT.providerClearing,
            direction: 'DEBIT',
            amount: kobo(25_000),
            currency: 'NGN',
          },
          {
            account: ACCOUNT.accountsReceivable,
            direction: 'CREDIT',
            amount: kobo(25_000),
            currency: 'NGN',
          },
        ],
      });

    const results = await Promise.all(Array.from({ length: 20 }, post));

    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await h.prisma.client.journalEntry.count({ where: { businessId: id } })).toBe(1);
    expect(await balanceOf(id, ACCOUNT.providerClearing)).toBe(kobo(25_000));
  });

  it('gives concurrent distinct entries distinct entry numbers', async () => {
    const { id } = await workspace('Entry Number Race Co');

    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        ledger.postEntry({
          businessId: id,
          description: `Concurrent entry ${index}`,
          sourceType: 'ADJUSTMENT',
          sourceId: `adj-${index}`,
          idempotencyKey: key(`race-${index}`),
          lines: [
            { account: ACCOUNT.bank, direction: 'DEBIT', amount: kobo(1_000), currency: 'NGN' },
            { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(1_000), currency: 'NGN' },
          ],
        }),
      ),
    );

    const entries = await h.prisma.client.journalEntry.findMany({
      where: { businessId: id },
      select: { entryNumber: true },
    });
    const numbers = entries.map((e) => e.entryNumber);
    expect(numbers).toHaveLength(10);
    expect(new Set(numbers).size).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// The materialized view must agree with the live query.
// ---------------------------------------------------------------------------

describe('balances', () => {
  it('reports the same figures through the view as through a direct query', async () => {
    const { id } = await workspace('View Agreement Co');

    await ledger.postEntry({
      businessId: id,
      description: 'Invoice issued',
      sourceType: 'INVOICE',
      sourceId: 'inv-v',
      idempotencyKey: key('view'),
      lines: [
        {
          account: ACCOUNT.accountsReceivable,
          direction: 'DEBIT',
          amount: kobo(268_750),
          currency: 'NGN',
        },
        { account: ACCOUNT.revenue, direction: 'CREDIT', amount: kobo(250_000), currency: 'NGN' },
        { account: ACCOUNT.vatPayable, direction: 'CREDIT', amount: kobo(18_750), currency: 'NGN' },
      ],
    });

    const [view, live] = await Promise.all([ledger.balances(id), ledger.balancesLive(id)]);

    const normalise = (rows: { code: string; currency: string; balance: bigint }[]) =>
      rows
        .map((row) => `${row.code}:${row.currency}:${row.balance.toString()}`)
        .sort()
        .join('|');

    expect(normalise(view)).toBe(normalise(live));
  });
});

// ---------------------------------------------------------------------------
// Invariants 1-4 under randomly generated event sequences.
//
// This is the test that matters. Anyone can make five hand-picked cases pass.
// ---------------------------------------------------------------------------

describe('invariants under random event sequences', () => {
  it('keeps every entry and the whole trial balance balanced, whatever happens', async () => {
    const { id } = await workspace('Property Co');

    /** The event kinds a real invoice lifecycle produces. */
    const event: fc.Arbitrary<LedgerEvent> = fc.oneof(
      fc.record({
        kind: fc.constant('invoice' as const),
        net: fc.integer({ min: 1, max: 5_000_000 }),
      }),
      fc.record({
        kind: fc.constant('payment' as const),
        amount: fc.integer({ min: 1, max: 5_000_000 }),
        fee: fc.integer({ min: 0, max: 200_000 }),
      }),
      fc.record({
        kind: fc.constant('overpayment' as const),
        amount: fc.integer({ min: 2, max: 5_000_000 }),
        excess: fc.integer({ min: 1, max: 100_000 }),
      }),
      fc.record({
        kind: fc.constant('refund' as const),
        amount: fc.integer({ min: 1, max: 1_000_000 }),
      }),
      fc.record({
        kind: fc.constant('writeOff' as const),
        amount: fc.integer({ min: 1, max: 1_000_000 }),
      }),
      fc.record({
        kind: fc.constant('settlement' as const),
        amount: fc.integer({ min: 1, max: 5_000_000 }),
      }),
      fc.record({
        kind: fc.constant('wht' as const),
        amount: fc.integer({ min: 1, max: 500_000 }),
      }),
    );

    let sequence = 0;

    await fc.assert(
      fc.asyncProperty(
        fc.array(event, { minLength: 1, maxLength: 12 }),
        async (events: LedgerEvent[]) => {
          for (const item of events) {
            sequence += 1;
            const idempotencyKey = `prop:${sequence}`;
            const lines: PostingLine[] = linesFor(item);

            await ledger.postEntry({
              businessId: id,
              description: `${item.kind} ${sequence}`,
              sourceType: 'ADJUSTMENT',
              sourceId: `prop-${sequence}`,
              idempotencyKey,
              lines,
            });
          }

          // Invariant 1: every entry balances, per currency.
          const perEntry = await h.prisma.client.$queryRawUnsafe<
            { entry_id: string; debits: bigint; credits: bigint }[]
          >(
            `SELECT l.entry_id,
                  SUM(CASE WHEN l.direction='DEBIT'  THEN l.amount ELSE 0 END)::BIGINT AS debits,
                  SUM(CASE WHEN l.direction='CREDIT' THEN l.amount ELSE 0 END)::BIGINT AS credits
             FROM journal_lines l
             JOIN journal_entries e ON e.id = l.entry_id
            WHERE e.business_id = $1
            GROUP BY l.entry_id, l.currency`,
            id,
          );
          for (const row of perEntry) {
            expect(BigInt(row.debits)).toBe(BigInt(row.credits));
          }

          // Invariant 2: the whole ledger balances per currency.
          for (const row of await ledger.trialBalance(id)) {
            expect(BigInt(row.debits)).toBe(BigInt(row.credits));
          }

          // The view must still agree with the live figures.
          const [view, live] = await Promise.all([ledger.balances(id), ledger.balancesLive(id)]);
          const key2 = (rows: { code: string; currency: string; balance: bigint }[]) =>
            rows
              .map((r) => `${r.code}:${r.currency}:${r.balance}`)
              .sort()
              .join('|');
          expect(key2(view)).toBe(key2(live));

          return true;
        },
      ),
      // Each run posts real rows to real Postgres, so the count is tuned to
      // stay useful without making the suite crawl.
      { numRuns: 25 },
    );
  }, 120_000);
});

// ---------------------------------------------------------------------------
// The health endpoint
// ---------------------------------------------------------------------------

describe('GET /api/health/ledger', () => {
  it('reports the books as balanced', async () => {
    const response = await api().get('/api/health/ledger').expect(200);
    expect(json<{ status: string; orphanEntries: number }>(response)).toMatchObject({
      status: 'ok',
      orphanEntries: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Caller mistakes should fail before the database has to catch them.
// ---------------------------------------------------------------------------

describe('rejecting malformed entries', () => {
  it('refuses an unbalanced entry', async () => {
    const { id } = await workspace('Unbalanced Co');
    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Does not balance',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-ub',
        idempotencyKey: key('ub'),
        lines: [
          { account: ACCOUNT.bank, direction: 'DEBIT', amount: 100_000n, currency: 'NGN' },
          { account: ACCOUNT.revenue, direction: 'CREDIT', amount: 99_999n, currency: 'NGN' },
        ],
      }),
    ).rejects.toThrow(/does not balance in NGN: debits 100000, credits 99999/);
  });

  it('refuses a single-line entry', async () => {
    const { id } = await workspace('One Line Co');
    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Only one side',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-one',
        idempotencyKey: key('one'),
        lines: [{ account: ACCOUNT.bank, direction: 'DEBIT', amount: 100n, currency: 'NGN' }],
      }),
    ).rejects.toThrow(/at least two lines/);
  });

  it('refuses a non-positive amount, since direction carries the sign', async () => {
    const { id } = await workspace('Signed Amount Co');
    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Negative line',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-sign',
        idempotencyKey: key('sign'),
        lines: [
          { account: ACCOUNT.bank, direction: 'DEBIT', amount: -100n, currency: 'NGN' },
          { account: ACCOUNT.revenue, direction: 'CREDIT', amount: -100n, currency: 'NGN' },
        ],
      }),
    ).rejects.toThrow(/must be positive/);
  });

  it('refuses a currency that is not a three-letter code', async () => {
    const { id } = await workspace('Bad Currency Co');
    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Lowercase currency',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-cur',
        idempotencyKey: key('cur'),
        lines: [
          { account: ACCOUNT.bank, direction: 'DEBIT', amount: 100n, currency: 'ngn' },
          { account: ACCOUNT.revenue, direction: 'CREDIT', amount: 100n, currency: 'ngn' },
        ],
      }),
    ).rejects.toThrow(/three-letter ISO code/);
  });

  it('refuses to post against a business with no chart of accounts', async () => {
    const { id } = await workspace('No Chart Co');
    await h.prisma.client.ledgerAccount.deleteMany({ where: { businessId: id } });

    await expect(
      ledger.postEntry({
        businessId: id,
        description: 'Nowhere to post',
        sourceType: 'ADJUSTMENT',
        sourceId: 'adj-nochart',
        idempotencyKey: key('nochart'),
        lines: [
          { account: ACCOUNT.bank, direction: 'DEBIT', amount: 100n, currency: 'NGN' },
          { account: ACCOUNT.revenue, direction: 'CREDIT', amount: 100n, currency: 'NGN' },
        ],
      }),
    ).rejects.toThrow(/no ledger account/);
  });
});
