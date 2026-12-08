/** Money is integer minor units. Intermediate results are exact rationals; nothing here uses floats for money. */
export type Currency = 'USD' | 'GBP' | 'EUR' | 'CAD' | 'AUD' | 'NZD' | 'JPY';
const EXPONENT: Record<Currency, number> = { USD: 2, GBP: 2, EUR: 2, CAD: 2, AUD: 2, NZD: 2, JPY: 0 };
export const CURRENCIES = Object.keys(EXPONENT) as [Currency, ...Currency[]];
export const exponentOf = (c: Currency): number => EXPONENT[c];
/** The number and date style used for each currency's businesses. */
export const localeFor = (c: Currency): string => ({ USD: 'en-US', GBP: 'en-GB', EUR: 'en-IE', CAD: 'en-CA', AUD: 'en-AU', NZD: 'en-NZ', JPY: 'ja-JP' } as Record<Currency, string>)[c] ?? 'en-US';

export function assertMinor(n: number, label = 'amount'): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${label} must be an integer number of minor units`);
}

export interface Ratio { n: bigint; d: bigint }
export const ratio = (n: number | bigint, d: number | bigint = 1): Ratio => {
  const r = { n: BigInt(n), d: BigInt(d) };
  if (r.d <= 0n) throw new Error('ratio denominator must be positive');
  return r;
};
export const mul = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.n, d: a.d * b.d });
export const min = (a: Ratio, b: Ratio): Ratio => (a.n * b.d <= b.n * a.d ? a : b);
export const gt = (a: Ratio, b: Ratio): boolean => a.n * b.d > b.n * a.d;
export const floorNonNegative = (a: Ratio): number => {
  if (a.n < 0n) throw new Error('floorNonNegative: negative');
  return Number(a.n / a.d);
};
/** Percent (max 2 decimals) to integer basis points. */
export const pctToBp = (pct: number): number => Math.round(pct * 100);
export const bpOf = (amount: number, bp: number): Ratio => ratio(BigInt(amount) * BigInt(bp), 10_000n);

export type PriceFormat = 'whole' | 'half' | 'any' | 'ending_95' | 'ending_99';

/** Largest permitted price that is <= amount, or null when there is none. Never rounds up. */
export function roundDownTo(amount: number, format: PriceFormat, currency: Currency): number | null {
  assertMinor(amount);
  const unit = 10 ** exponentOf(currency);
  if (format === 'any' || unit === 1) return amount >= 0 ? amount : null;
  const step = format === 'half' ? unit / 2 : unit;
  const ending = format === 'ending_95' ? 95 : format === 'ending_99' ? 99 : 0;
  const n = Math.floor((amount - ending) / step);
  return n < 0 ? null : n * step + ending;
}

/** Exact parse. Accepts currency symbols and grouping commas; returns null for anything ambiguous. */
export function parseMoney(text: string, currency: Currency): number | null {
  const s = text.trim().replace(/^(?:[A-Z]{3}\s?)?[£$€¥]?\s?/, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const exp = exponentOf(currency);
  const frac = m[2] ?? '';
  if (frac.length > exp) return null;
  const v = Number(m[1]!.replace(/,/g, '') + frac.padEnd(exp, '0'));
  return Number.isSafeInteger(v) ? v : null;
}

export function formatMoney(amount: number, currency: Currency, locale: string): string {
  assertMinor(amount);
  const exp = exponentOf(currency);
  const s = String(Math.abs(amount)).padStart(exp + 1, '0');
  const frac = exp ? s.slice(-exp) : '';
  const digits = Number(frac || 0) === 0 ? 0 : exp;
  // The decimal string reaches Intl exactly, so there is no binary-float step.
  const text = `${amount < 0 ? '-' : ''}${s.slice(0, s.length - exp)}${digits ? '.' + frac : ''}`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(text as unknown as number);
}
