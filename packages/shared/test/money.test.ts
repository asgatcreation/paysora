import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  BASIS_POINTS_TOTAL,
  MoneyError,
  abs,
  add,
  allocateByBasisPoints,
  allocateEvenly,
  compare,
  convert,
  equals,
  format,
  fromMajor,
  isNegative,
  isZero,
  max,
  min,
  money,
  mulBasisPoints,
  mulQuantity,
  naira,
  negate,
  subtract,
  sum,
  toMajor,
  zero,
} from '../src/money';

describe('money()', () => {
  it('accepts an integer number of minor units', () => {
    expect(money(25_000, 'NGN')).toEqual({ amount: 25_000, currency: 'NGN' });
  });

  it('rejects a float, which is the bug this type exists to prevent', () => {
    expect(() => money(1500.5, 'NGN')).toThrow(MoneyError);
    expect(() => money(0.1 + 0.2, 'NGN')).toThrow(MoneyError);
  });

  it('rejects non-finite amounts', () => {
    expect(() => money(Number.NaN, 'NGN')).toThrow(MoneyError);
    expect(() => money(Number.POSITIVE_INFINITY, 'NGN')).toThrow(MoneyError);
  });

  it('rejects amounts beyond the safe integer range', () => {
    expect(() => money(Number.MAX_SAFE_INTEGER + 2, 'NGN')).toThrow(MoneyError);
  });

  it('allows negative amounts, which credit balances need', () => {
    expect(money(-5_000, 'NGN').amount).toBe(-5_000);
  });
});

describe('fromMajor() and naira()', () => {
  it('converts major units to minor', () => {
    expect(naira(250).amount).toBe(25_000);
    expect(naira(1500.5).amount).toBe(150_050);
    expect(fromMajor(10, 'USD').amount).toBe(1_000);
  });

  it('rejects more decimal places than the currency supports', () => {
    expect(() => naira(100.555)).toThrow(MoneyError);
  });

  it('round-trips through toMajor', () => {
    expect(toMajor(naira(268_750))).toBe(268_750);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts', () => {
    expect(add(naira(100), naira(50)).amount).toBe(15_000);
    expect(subtract(naira(100), naira(150)).amount).toBe(-5_000);
  });

  it('refuses to mix currencies', () => {
    expect(() => add(naira(100), money(100, 'USD'))).toThrow(/Cannot add NGN and USD/);
    expect(() => subtract(naira(100), money(100, 'USD'))).toThrow(MoneyError);
    expect(() => compare(naira(100), money(100, 'USD'))).toThrow(MoneyError);
  });

  it('sums a list', () => {
    expect(sum([naira(10), naira(20), naira(30)], 'NGN').amount).toBe(6_000);
    expect(sum([], 'NGN')).toEqual(zero('NGN'));
  });

  it('compares, negates and takes absolute values', () => {
    expect(compare(naira(10), naira(20))).toBeLessThan(0);
    expect(equals(naira(10), naira(10))).toBe(true);
    expect(equals(naira(10), money(1_000, 'USD'))).toBe(false);
    expect(isZero(zero('NGN'))).toBe(true);
    expect(isNegative(negate(naira(5)))).toBe(true);
    expect(abs(naira(-5)).amount).toBe(500);
    expect(min(naira(1), naira(2)).amount).toBe(100);
    expect(max(naira(1), naira(2)).amount).toBe(200);
  });

  it('multiplies by a whole quantity only', () => {
    expect(mulQuantity(naira(1_000), 3).amount).toBe(300_000);
    expect(() => mulQuantity(naira(1_000), 1.5)).toThrow(MoneyError);
  });
});

describe('mulBasisPoints() — tax maths', () => {
  // These are the exact figures from docs/03-ledger-design.md. If this test
  // fails, either the maths or the documentation is wrong.
  it('computes 7.5% VAT on the worked example', () => {
    const net = naira(250_000);
    expect(mulBasisPoints(net, 750).amount).toBe(1_875_000); // ₦18,750.00
    expect(add(net, mulBasisPoints(net, 750)).amount).toBe(26_875_000); // ₦268,750.00
  });

  it('computes 5% withholding tax on the worked example', () => {
    expect(mulBasisPoints(naira(250_000), 500).amount).toBe(1_250_000); // ₦12,500.00
  });

  it('is the identity at 100%', () => {
    expect(mulBasisPoints(naira(1_234.56), BASIS_POINTS_TOTAL).amount).toBe(123_456);
  });

  it('rounds half away from zero by default', () => {
    // 5 kobo at 50% = 2.5 kobo exactly.
    expect(mulBasisPoints(money(5, 'NGN'), 5_000).amount).toBe(3);
    expect(mulBasisPoints(money(-5, 'NGN'), 5_000).amount).toBe(-3);
  });

  it('supports banker’s rounding when an unbiased rule is wanted', () => {
    expect(mulBasisPoints(money(5, 'NGN'), 5_000, 'half-even').amount).toBe(2);
    expect(mulBasisPoints(money(15, 'NGN'), 5_000, 'half-even').amount).toBe(8);
  });

  it('supports explicit down and up rounding', () => {
    expect(mulBasisPoints(money(5, 'NGN'), 5_000, 'down').amount).toBe(2);
    expect(mulBasisPoints(money(5, 'NGN'), 5_000, 'up').amount).toBe(3);
  });

  it('rejects a fractional rate', () => {
    expect(() => mulBasisPoints(naira(100), 7.5)).toThrow(MoneyError);
  });
});

describe('allocateByBasisPoints() — splits', () => {
  it('splits a clean percentage', () => {
    const parts = allocateByBasisPoints(naira(1_000), [9_000, 1_000]);
    expect(parts.map((p) => p.amount)).toEqual([90_000, 10_000]);
  });

  it('gives the rounding remainder to the first (main) share', () => {
    // 100 kobo split three ways: 33.33 each, 1 kobo left over.
    const parts = allocateByBasisPoints(money(100, 'NGN'), [1, 1, 1]);
    expect(parts.map((p) => p.amount)).toEqual([34, 33, 33]);
  });

  it('never loses or invents a kobo', () => {
    const parts = allocateByBasisPoints(money(10_000, 'NGN'), [3_333, 3_333, 3_334]);
    expect(parts.reduce((acc, p) => acc + p.amount, 0)).toBe(10_000);
  });

  it('rejects empty, negative or all-zero shares', () => {
    expect(() => allocateByBasisPoints(naira(100), [])).toThrow(MoneyError);
    expect(() => allocateByBasisPoints(naira(100), [-1, 2])).toThrow(MoneyError);
    expect(() => allocateByBasisPoints(naira(100), [0, 0])).toThrow(MoneyError);
    expect(() => allocateByBasisPoints(naira(100), [1.5, 1])).toThrow(MoneyError);
  });

  it('splits evenly into n parts', () => {
    const parts = allocateEvenly(money(1_000, 'NGN'), 3);
    expect(parts.map((p) => p.amount)).toEqual([334, 333, 333]);
    expect(() => allocateEvenly(naira(10), 0)).toThrow(MoneyError);
  });

  it('spreads an even split’s remainder one unit at a time, not all on the first part', () => {
    // Regression test. A property test caught allocateEvenly returning
    // [5,1,1,1,1,1] here, because it delegated to the basis-points rule, which
    // gives the whole remainder to the main account.
    expect(allocateEvenly(money(10, 'NGN'), 6).map((p) => p.amount)).toEqual([2, 2, 2, 2, 1, 1]);
  });

  it('handles a negative even split, which credit notes produce', () => {
    const parts = allocateEvenly(money(-10, 'NGN'), 6);
    expect(parts.map((p) => p.amount)).toEqual([-2, -2, -2, -2, -1, -1]);
    expect(parts.reduce((acc, p) => acc + p.amount, 0)).toBe(-10);
  });

  it('keeps the documented basis-points rule: remainder to the main share', () => {
    // These two rules differ on purpose; see the note on allocateEvenly.
    expect(
      allocateByBasisPoints(money(10, 'NGN'), [1, 1, 1, 1, 1, 1]).map((p) => p.amount),
    ).toEqual([5, 1, 1, 1, 1, 1]);
  });
});

describe('convert()', () => {
  it('converts using an explicit stored rate', () => {
    // $1,000.00 at ₦1,580 per dollar.
    expect(convert(money(100_000, 'USD'), 'NGN', 158_000).amount).toBe(158_000_000);
  });

  it('rejects a non-positive rate', () => {
    expect(() => convert(money(100, 'USD'), 'NGN', 0)).toThrow(MoneyError);
    expect(() => convert(money(100, 'USD'), 'NGN', -5)).toThrow(MoneyError);
  });
});

describe('format()', () => {
  it('formats naira for display', () => {
    const formatted = format(naira(250_000));
    expect(formatted).toContain('250,000');
    expect(formatted).toMatch(/[₦N]/);
  });

  it('can hide decimals for compact display', () => {
    expect(format(naira(250_000), { showDecimals: false })).not.toContain('.00');
  });
});

// ---------------------------------------------------------------------------
// Property-based tests. These are the ones that actually prove the maths: they
// assert the invariants hold for thousands of generated inputs, not just the
// cases I happened to think of.
// ---------------------------------------------------------------------------

const safeAmount = fc.integer({ min: 0, max: 1_000_000_000_000 });
const shareArray = fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 12 });

describe('properties', () => {
  it('a split always sums to exactly the whole', () => {
    fc.assert(
      fc.property(safeAmount, shareArray, (amount, shares) => {
        // Skip the invalid-input case, which is covered by its own test.
        fc.pre(shares.reduce((a, b) => a + b, 0) > 0);

        const parts = allocateByBasisPoints(money(amount, 'NGN'), shares);
        const total = parts.reduce((acc, p) => acc + p.amount, 0);
        expect(total).toBe(amount);
      }),
      { numRuns: 2_000 },
    );
  });

  it('a split produces exactly one part per share', () => {
    fc.assert(
      fc.property(safeAmount, shareArray, (amount, shares) => {
        fc.pre(shares.reduce((a, b) => a + b, 0) > 0);
        expect(allocateByBasisPoints(money(amount, 'NGN'), shares)).toHaveLength(shares.length);
      }),
      { numRuns: 500 },
    );
  });

  it('an even split always sums to exactly the whole', () => {
    fc.assert(
      fc.property(safeAmount, fc.integer({ min: 1, max: 60 }), (amount, parts) => {
        const allocated = allocateEvenly(money(amount, 'NGN'), parts);
        expect(allocated.reduce((acc, p) => acc + p.amount, 0)).toBe(amount);
      }),
      { numRuns: 1_000 },
    );
  });

  it('every part of an even split differs from the others by at most one minor unit', () => {
    fc.assert(
      fc.property(safeAmount, fc.integer({ min: 1, max: 60 }), (amount, parts) => {
        const amounts = allocateEvenly(money(amount, 'NGN'), parts).map((p) => p.amount);
        expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 1_000 },
    );
  });

  it('add and subtract are inverses', () => {
    fc.assert(
      fc.property(safeAmount, safeAmount, (a, b) => {
        const start = money(a, 'NGN');
        const delta = money(b, 'NGN');
        expect(subtract(add(start, delta), delta)).toEqual(start);
      }),
      { numRuns: 1_000 },
    );
  });

  it('addition is commutative and associative', () => {
    fc.assert(
      fc.property(safeAmount, safeAmount, safeAmount, (a, b, c) => {
        const x = money(a, 'NGN');
        const y = money(b, 'NGN');
        const z = money(c, 'NGN');
        expect(add(x, y)).toEqual(add(y, x));
        expect(add(add(x, y), z)).toEqual(add(x, add(y, z)));
      }),
      { numRuns: 1_000 },
    );
  });

  it('every operation yields an integer amount', () => {
    fc.assert(
      fc.property(safeAmount, fc.integer({ min: 0, max: 10_000 }), (amount, bp) => {
        const value = money(amount, 'NGN');
        expect(Number.isInteger(mulBasisPoints(value, bp).amount)).toBe(true);
        expect(Number.isInteger(negate(value).amount)).toBe(true);
        expect(Number.isInteger(abs(value).amount)).toBe(true);
      }),
      { numRuns: 1_000 },
    );
  });

  it('a rate and its complement sum back to the whole', () => {
    // The VAT-inclusive/exclusive split must not leak a kobo. With half-up
    // rounding on both sides the pair can differ by one minor unit, so this
    // asserts the documented bound rather than exact equality.
    fc.assert(
      fc.property(safeAmount, fc.integer({ min: 0, max: 10_000 }), (amount, bp) => {
        const value = money(amount, 'NGN');
        const part = mulBasisPoints(value, bp);
        const rest = mulBasisPoints(value, BASIS_POINTS_TOTAL - bp);
        expect(Math.abs(part.amount + rest.amount - amount)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 1_000 },
    );
  });
});
