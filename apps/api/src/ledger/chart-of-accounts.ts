import type { LedgerAccountType, NormalBalance, Prisma } from '@paysora/db';

/**
 * The chart of accounts every business starts with.
 *
 * This is the single source of truth for the codes used throughout the
 * ledger, and it mirrors docs/03-ledger-design.md section 3 exactly. The
 * codes are stable and referenced by name elsewhere (see `ACCOUNT`), so a
 * posting rule never carries a bare string literal.
 */
export interface ChartAccount {
  code: string;
  name: string;
  type: LedgerAccountType;
  normalBalance: NormalBalance;
  /** Why this account exists, kept here so the seed documents itself. */
  note: string;
}

export const CHART_OF_ACCOUNTS: readonly ChartAccount[] = [
  {
    code: '1000',
    name: 'Bank',
    type: 'ASSET',
    normalBalance: 'DEBIT',
    note: "Money that has actually landed in the business's bank account.",
  },
  {
    code: '1100',
    name: 'Provider Clearing',
    type: 'ASSET',
    normalBalance: 'DEBIT',
    note: 'Collected by the provider but not yet paid out. One sub-account per provider connection.',
  },
  {
    code: '1200',
    name: 'Accounts Receivable',
    type: 'ASSET',
    normalBalance: 'DEBIT',
    note: 'What clients owe.',
  },
  {
    code: '1300',
    name: 'WHT Receivable',
    type: 'ASSET',
    normalBalance: 'DEBIT',
    note: 'Withholding tax a client deducted and will remit to FIRS on the business’s behalf. A tax credit, so an asset — never a discount or a fee.',
  },
  {
    code: '1400',
    name: 'Cash',
    type: 'ASSET',
    normalBalance: 'DEBIT',
    note: 'Offline payments marked as paid manually.',
  },
  {
    code: '2000',
    name: 'VAT Payable',
    type: 'LIABILITY',
    normalBalance: 'CREDIT',
    note: "VAT collected on behalf of FIRS. Not the business's money.",
  },
  {
    code: '2100',
    name: 'Customer Credits',
    type: 'LIABILITY',
    normalBalance: 'CREDIT',
    note: 'Overpayments and unused credit notes — owed back to the client.',
  },
  {
    code: '2200',
    name: 'Customer Deposits',
    type: 'LIABILITY',
    normalBalance: 'CREDIT',
    note: 'Money taken before the work is invoiced, so unearned.',
  },
  {
    code: '3000',
    name: 'Opening Balance Equity',
    type: 'EQUITY',
    normalBalance: 'CREDIT',
    note: 'Used only when importing historical balances.',
  },
  {
    code: '4000',
    name: 'Revenue',
    type: 'INCOME',
    normalBalance: 'CREDIT',
    note: 'Earned income.',
  },
  {
    code: '4100',
    name: 'Late Fees',
    type: 'INCOME',
    normalBalance: 'CREDIT',
    note: 'Charged on overdue invoices.',
  },
  {
    code: '4900',
    name: 'FX Gain',
    type: 'INCOME',
    normalBalance: 'CREDIT',
    note: 'Favourable movement between invoicing and settlement.',
  },
  {
    code: '5000',
    name: 'Provider Fees',
    type: 'EXPENSE',
    normalBalance: 'DEBIT',
    note: "Paystack/Flutterwave charges. Always taken from the provider's own response, never calculated here.",
  },
  {
    code: '5100',
    name: 'Bad Debt',
    type: 'EXPENSE',
    normalBalance: 'DEBIT',
    note: 'Written-off invoices. Revenue stays as earned; the loss is an expense.',
  },
  {
    code: '5900',
    name: 'FX Loss',
    type: 'EXPENSE',
    normalBalance: 'DEBIT',
    note: 'Adverse movement between invoicing and settlement.',
  },
] as const;

/**
 * Named codes, so posting rules read as accounting rather than as numbers.
 * `ACCOUNT.whtReceivable` says what it means; '1300' does not.
 */
export const ACCOUNT = {
  bank: '1000',
  providerClearing: '1100',
  accountsReceivable: '1200',
  whtReceivable: '1300',
  cash: '1400',
  vatPayable: '2000',
  customerCredits: '2100',
  customerDeposits: '2200',
  openingBalanceEquity: '3000',
  revenue: '4000',
  lateFees: '4100',
  fxGain: '4900',
  providerFees: '5000',
  badDebt: '5100',
  fxLoss: '5900',
} as const satisfies Record<string, string>;

export type AccountCode = (typeof ACCOUNT)[keyof typeof ACCOUNT];

/**
 * Seeds the chart for a business. Idempotent: `skipDuplicates` means running
 * it twice, or against a business that already has part of the chart, adds
 * only what is missing. That matters because this runs both at workspace
 * creation and as a backfill.
 */
export async function seedChartOfAccounts(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<number> {
  const result = await tx.ledgerAccount.createMany({
    data: CHART_OF_ACCOUNTS.map((account) => ({
      businessId,
      code: account.code,
      name: account.name,
      type: account.type,
      normalBalance: account.normalBalance,
    })),
    skipDuplicates: true,
  });
  return result.count;
}
