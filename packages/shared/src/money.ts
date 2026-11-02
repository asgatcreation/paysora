/**
 * Money.
 *
 * Every amount in Paysora is an **integer in the currency's minor unit** — kobo
 * for NGN, cents for USD. There are no floating-point amounts anywhere: not in
 * the database, not in the API, not in test fixtures.
 *
 * This mirrors the `Money` type in naija-pay's API contract on purpose. Once
 * `@asgatcreation/naija-pay` is published, this module re-exports from it
 * instead of defining its own, and nothing else in Paysora has to change.
 */

export type Currency = 'NGN' | 'USD' | 'GBP' | 'EUR' | 'GHS' | 'KES' | 'ZAR';

export interface Money {
  /** Integer, in the currency's minor unit. Never a float. */
  readonly amount: number;
  readonly currency: Currency;
}

/** Basis points: 10_000 bp = 100%. Tax and split rates are integers in bp. */
export const BASIS_POINTS_TOTAL = 10_000;

const MINOR_UNIT_EXPONENT: Record<Currency, number> = {
  NGN: 2,
  USD: 2,
  GBP: 2,
  EUR: 2,
  GHS: 2,
  KES: 2,
  ZAR: 2,
};

export class MoneyError extends Error {
  override readonly name = 'MoneyError';
}

export function minorUnitExponent(currency: Currency): number {
  const exponent = MINOR_UNIT_EXPONENT[currency];
  if (exponent === undefined) {
    throw new MoneyError(`Unknown currency: ${String(currency)}`);
  }
  return exponent;
}

/**
 * Construct a Money value from an integer amount of minor units.
 *
 * Throws on a non-integer, a non-finite number, or anything beyond
 * `Number.MAX_SAFE_INTEGER` — silently losing precision on a money amount is
 * the exact bug this type exists to prevent.
 */
export function money(amount: number, currency: Currency): Money {
  if (!Number.isFinite(amount)) {
    throw new MoneyError(`Amount must be finite, got ${String(amount)}`);
  }
  if (!Number.isInteger(amount)) {
    throw new MoneyError(
      `Amount must be an integer number of minor units, got ${String(amount)}. ` +
        `Did you pass a major unit (e.g. 1500.50) instead of minor (150050)?`,
    );
  }
  if (!Number.isSafeInteger(amount)) {
    throw new MoneyError(`Amount exceeds the safe integer range: ${String(amount)}`);
  }
  minorUnitExponent(currency);
  return { amount, currency };
}

/** Build Money from a major-unit value, e.g. `fromMajor(1500.5, 'NGN')` -> 150050 kobo. */
export function fromMajor(major: number, currency: Currency): Money {
  if (!Number.isFinite(major)) {
    throw new MoneyError(`Amount must be finite, got ${String(major)}`);
  }
  const factor = 10 ** minorUnitExponent(currency);
  const minor = Math.round(major * factor);
  // Guard against a major value with more decimals than the currency allows.
  if (Math.abs(major * factor - minor) > 1e-6) {
    throw new MoneyError(
      `${String(major)} has more decimal places than ${currency} supports ` +
        `(${String(minorUnitExponent(currency))}).`,
    );
  }
  return money(minor, currency);
}

/** Naira helper: `naira(250)` -> 25_000 kobo. */
export function naira(major: number): Money {
  return fromMajor(major, 'NGN');
}

export function zero(currency: Currency): Money {
  return { amount: 0, currency };
}

export function toMajor(value: Money): number {
  return value.amount / 10 ** minorUnitExponent(value.currency);
}

function assertSameCurrency(a: Money, b: Money, operation: string): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(
      `Cannot ${operation} ${a.currency} and ${b.currency}. ` +
        `Convert explicitly with a stored exchange rate instead.`,
    );
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b, 'add');
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b, 'subtract');
  return money(a.amount - b.amount, a.currency);
}

export function sum(values: readonly Money[], currency: Currency): Money {
  return values.reduce<Money>((acc, value) => add(acc, value), zero(currency));
}

export function negate(value: Money): Money {
  return money(-value.amount, value.currency);
}

export function abs(value: Money): Money {
  return money(Math.abs(value.amount), value.currency);
}

/** Negative when `a < b`, zero when equal, positive when `a > b`. */
export function compare(a: Money, b: Money): number {
  assertSameCurrency(a, b, 'compare');
  return a.amount - b.amount;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

export function isZero(value: Money): boolean {
  return value.amount === 0;
}

export function isNegative(value: Money): boolean {
  return value.amount < 0;
}

export function isPositive(value: Money): boolean {
  return value.amount > 0;
}

export function min(a: Money, b: Money): Money {
  return compare(a, b) <= 0 ? a : b;
}

export function max(a: Money, b: Money): Money {
  return compare(a, b) >= 0 ? a : b;
}

export type Rounding = 'half-up' | 'half-even' | 'down' | 'up';

/**
 * Round a non-integer quotient to an integer under an explicit rule.
 *
 * `half-up` rounds a tie away from zero (0.5 -> 1, -0.5 -> -1), which is what
 * Nigerian tax practice expects. `half-even` (banker's rounding) is available
 * where an unbiased rule matters.
 */
function roundTo(value: number, rounding: Rounding): number {
  switch (rounding) {
    case 'down':
      return Math.trunc(value);
    case 'up':
      return value < 0 ? Math.floor(value) : Math.ceil(value);
    case 'half-even': {
      const floor = Math.floor(value);
      const diff = value - floor;
      if (diff > 0.5) return floor + 1;
      if (diff < 0.5) return floor;
      return floor % 2 === 0 ? floor : floor + 1;
    }
    case 'half-up':
    default: {
      const sign = value < 0 ? -1 : 1;
      return sign * Math.round(Math.abs(value));
    }
  }
}

/**
 * Multiply by a rate in basis points. This is how VAT, withholding tax and
 * percentage discounts are computed.
 *
 *   mulBasisPoints(naira(250_000), 750)  // 7.5% VAT -> 1_875_000 kobo
 */
export function mulBasisPoints(
  value: Money,
  basisPoints: number,
  rounding: Rounding = 'half-up',
): Money {
  if (!Number.isInteger(basisPoints)) {
    throw new MoneyError(`Basis points must be an integer, got ${String(basisPoints)}`);
  }
  const exact = (value.amount * basisPoints) / BASIS_POINTS_TOTAL;
  return money(roundTo(exact, rounding), value.currency);
}

/** Multiply by a whole quantity, e.g. an invoice line's quantity. */
export function mulQuantity(value: Money, quantity: number): Money {
  if (!Number.isInteger(quantity)) {
    throw new MoneyError(`Quantity must be an integer, got ${String(quantity)}`);
  }
  return money(value.amount * quantity, value.currency);
}

/**
 * Split an amount across basis-point shares with **no money lost or invented**.
 *
 * The parts always sum to exactly the whole. Any rounding remainder goes to the
 * first share, which by convention is the main account — the same rule
 * naija-pay documents, so a split computed here and a split computed there
 * agree to the kobo.
 */
export function allocateByBasisPoints(value: Money, shares: readonly number[]): Money[] {
  if (shares.length === 0) {
    throw new MoneyError('Cannot allocate across zero shares');
  }
  for (const share of shares) {
    if (!Number.isInteger(share) || share < 0) {
      throw new MoneyError(`Each share must be a non-negative integer, got ${String(share)}`);
    }
  }
  const totalShares = shares.reduce((acc, share) => acc + share, 0);
  if (totalShares === 0) {
    throw new MoneyError('Shares must not all be zero');
  }

  const parts = shares.map((share) =>
    // Truncate every part, then hand the remainder back. Truncating first
    // guarantees the remainder is non-negative and never over-allocates.
    Math.trunc((value.amount * share) / totalShares),
  );
  const allocated = parts.reduce((acc, part) => acc + part, 0);
  const remainder = value.amount - allocated;
  parts[0] = (parts[0] ?? 0) + remainder;

  return parts.map((part) => money(part, value.currency));
}

/**
 * Split an amount into `n` as-equal-as-possible parts, summing exactly to the
 * whole. Used for instalment plans and part-payment schedules.
 *
 * Note this uses a **different remainder rule** from `allocateByBasisPoints`,
 * deliberately. There the remainder goes wholly to the main account, because
 * that is what a marketplace split means and what naija-pay documents. Here the
 * remainder is spread one minor unit at a time across the leading parts, so no
 * two instalments differ by more than one kobo — `allocateByBasisPoints` with
 * equal shares would instead put the entire remainder on the first instalment
 * (splitting ₦0.10 six ways as 5,1,1,1,1,1 rather than 2,2,2,2,1,1).
 */
export function allocateEvenly(value: Money, parts: number): Money[] {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new MoneyError(`Parts must be a positive integer, got ${String(parts)}`);
  }

  const base = Math.trunc(value.amount / parts);
  const amounts = new Array<number>(parts).fill(base);

  // |remainder| is always < parts, so this distributes at most one unit per part.
  let remainder = value.amount - base * parts;
  const step = remainder < 0 ? -1 : 1;
  for (let index = 0; remainder !== 0; index += 1, remainder -= step) {
    amounts[index] = (amounts[index] ?? 0) + step;
  }

  return amounts.map((amount) => money(amount, value.currency));
}

/**
 * Convert between currencies using an explicit rate, expressed as minor units
 * of `to` per **one major unit** of `from`.
 *
 * Invoices store the rate they were issued at, so a report can always be
 * reproduced. There is deliberately no implicit or ambient rate lookup here.
 */
export function convert(
  value: Money,
  to: Currency,
  rateMinorPerMajor: number,
  rounding: Rounding = 'half-up',
): Money {
  if (!Number.isFinite(rateMinorPerMajor) || rateMinorPerMajor <= 0) {
    throw new MoneyError(
      `Exchange rate must be a positive number, got ${String(rateMinorPerMajor)}`,
    );
  }
  const fromFactor = 10 ** minorUnitExponent(value.currency);
  const exact = (value.amount / fromFactor) * rateMinorPerMajor;
  return money(roundTo(exact, rounding), to);
}

const FORMAT_CACHE = new Map<string, Intl.NumberFormat>();

/**
 * Format for display, e.g. `₦250,000.00`.
 *
 * Display only — never parse a formatted string back into Money.
 */
export function format(
  value: Money,
  options: { locale?: string; showDecimals?: boolean } = {},
): string {
  const { locale = 'en-NG', showDecimals = true } = options;
  const digits = showDecimals ? minorUnitExponent(value.currency) : 0;
  const cacheKey = `${locale}:${value.currency}:${String(digits)}`;

  let formatter = FORMAT_CACHE.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: value.currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    FORMAT_CACHE.set(cacheKey, formatter);
  }
  return formatter.format(toMajor(value));
}
