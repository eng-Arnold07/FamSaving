import type { Rational } from './types.js';

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) {
    const temp = x % y;
    x = y;
    y = temp;
  }
  return x;
}

export function assertWholeUgx(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a whole UGX integer`);
  }
}

export function rational(num: number | bigint, den: number | bigint = 1n): Rational {
  const n = typeof num === 'bigint' ? num : BigInt(Math.trunc(num));
  const d = typeof den === 'bigint' ? den : BigInt(Math.trunc(den));
  if (typeof num === 'number' && !Number.isSafeInteger(num)) {
    throw new Error('Rational numerator must be a safe integer');
  }
  if (typeof den === 'number' && !Number.isSafeInteger(den)) {
    throw new Error('Rational denominator must be a safe integer');
  }
  if (d === 0n) {
    throw new Error('Rational denominator cannot be zero');
  }
  const sign = d < 0n ? -1n : 1n;
  const sn = n * sign;
  const sd = d * sign;
  const g = gcdBigInt(sn, sd);
  return { num: sn / g, den: sd / g };
}

export const ZERO_RATIONAL: Rational = { num: 0n, den: 1n };

export function addRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function mulRational(a: Rational, b: Rational): Rational {
  return rational(a.num * b.num, a.den * b.den);
}

export function divRational(a: Rational, b: Rational): Rational {
  if (b.num === 0n) {
    throw new Error('Cannot divide by zero rational');
  }
  return rational(a.num * b.den, a.den * b.num);
}

/**
 * Exact half-away-from-zero rounding of a Rational to the nearest integer.
 */
export function roundHalfUpToInt(r: Rational): number {
  const negative = r.num < 0n;
  const absNum = negative ? -r.num : r.num;
  const quotient = absNum / r.den;
  const remainder = absNum % r.den;
  const rounded = remainder * 2n >= r.den ? quotient + 1n : quotient;
  return Number(negative ? -rounded : rounded);
}

/**
 * Exact half-away-from-zero rounding of a Rational to the nearest multiple of `unit` (e.g. 100 UGX).
 */
export function roundToNearestUnit(r: Rational, unit: number): number {
  assertWholeUgx(unit, 'roundingUnit');
  if (unit <= 0) {
    throw new Error('roundingUnit must be positive');
  }
  const scaled = divRational(r, rational(unit));
  return roundHalfUpToInt(scaled) * unit;
}

export function rationalToNumber(r: Rational): number {
  return Number(r.num) / Number(r.den);
}
