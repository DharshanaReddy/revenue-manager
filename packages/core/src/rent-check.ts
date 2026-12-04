/**
 * The free rent check. Runs in the browser: the file never leaves the visitor's computer.
 * Prices every row with the same engine and the Balanced preset, and never fills a gap with made-up data:
 * anything missing is either a stated assumption that cannot raise the figure, or a skipped row with its reason.
 */
import { addMonths, isIsoDate, type IsoDate } from './dates.ts';
import { exponentOf, type Currency } from './money.ts';
import { priceLease, type LeaseInput, type Proposal, type SkipReason } from './pricing-engine.ts';
import { applyPreset, defaultSettings } from './settings.ts';

export type Cell = string | number | boolean | Date | null;
export const FIELDS = ['unit', 'unit_type', 'current_rent', 'street_rate', 'move_in_date', 'last_increase_date', 'status', 'delinquent'] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, number>>;
export const FIELD_LABELS: Record<Field, string> = {
  unit: 'Unit', unit_type: 'Size or type', current_rent: 'Current rent', street_rate: 'Street or web rate',
  move_in_date: 'Move-in date', last_increase_date: 'Last increase date', status: 'Status (occupied or vacant)', delinquent: 'Behind on payments',
};
export const LIMITS = { maxBytes: 10 * 1024 * 1024, maxRows: 20_000 } as const;

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const SYNONYMS: Record<Field, RegExp> = {
  unit: /^(unit|unit (no|number|id|name|label)|space|space (no|number)|locker|bay)$/,
  unit_type: /^(size|unit size|type|unit type|unit size type|dimensions|category)$/,
  current_rent: /^(rent|current rent|monthly rent|rent amount|rate|current rate|tenant rate|in place rent|actual rent)$/,
  street_rate: /^(street rate|street|web rate|online rate|standard rate|list rate|list price|market rate|asking rate|street price)$/,
  move_in_date: /^(move in|move in date|movein|start date|lease start|lease start date|rental start|date in)$/,
  last_increase_date: /^(last increase|last increase date|last rate change|last rent change|last ecri|last ecri date|rate changed)$/,
  status: /^(status|unit status|occupancy|occupied|vacancy)$/,
  delinquent: /^(delinquent|delinquency|in arrears|arrears|past due|overdue)$/,
};
/** Columns that could hold personal details. They are never mapped and never read. */
const PERSONAL = /(^| )(name|first|last|surname|tenant|customer|email|e mail|phone|mobile|tel|telephone|address|street address|postcode|post code|zip|city|dob|birth|ssn|passport|account)( |$)/;

export interface Detected { mapping: Mapping; personal: number[] }
export function detectColumns(headers: string[]): Detected {
  const mapping: Mapping = {}, personal: number[] = [];
  headers.forEach((h, i) => {
    const n = norm(String(h ?? ''));
    const field = FIELDS.find(f => SYNONYMS[f].test(n));
    // "Street rate" contains "street" but is not an address; check fields first.
    if (field && mapping[field] === undefined) mapping[field] = i;
    else if (!field && PERSONAL.test(n)) personal.push(i);
  });
  return { mapping, personal };
}
export const isPersonalColumn = (header: string) => !FIELDS.some(f => SYNONYMS[f].test(norm(header))) && PERSONAL.test(norm(header));

/** Amounts as written in rent rolls: "£1,234.50", "1.234,50", "$95", 95, "95.00 GBP". Returns minor units or null. */
export function parseAmount(v: Cell, currency: Currency): number | null {
  const exp = exponentOf(currency);
  if (typeof v === 'number') { const m = Math.round(v * 10 ** exp); return Number.isFinite(v) && v > 0 && Number.isSafeInteger(m) ? m : null; }
  if (typeof v !== 'string') return null;
  let s = v.replace(/[\s ]|[A-Z]{3}|[£$€¥]/g, '');
  if (!s || /[^\d.,]/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else if (lastComma >= 0) s = /,\d{1,2}$/.test(s) && (s.match(/,/g) ?? []).length === 1 ? s.replace(',', '.') : s.replace(/,/g, '');
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '');
  const [whole, frac = ''] = s.split('.');
  if (!whole || !/^\d+$/.test(whole) || !/^\d*$/.test(frac) || frac.length > Math.max(exp, 2)) return null;
  const m = Number(whole) * 10 ** exp + Math.round(Number(`0.${frac || '0'}`) * 10 ** exp);
  return Number.isSafeInteger(m) && m > 0 ? m : null;
}

export type DateOrder = 'DMY' | 'MDY';
/** Dates from spreadsheets (Date cells) or text: 2024-03-01, 01/03/2024, 1.3.24. */
export function parseDate(v: Cell, order: DateOrder): IsoDate | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  const [a, b, y] = [+m[1]!, +m[2]!, m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!];
  return order === 'DMY' ? iso(y, b, a) : iso(y, a, b);
}
const iso = (y: number, mo: number, d: number): IsoDate | null => {
  const s = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(s) ? s : null;
};
/** Which way round dates are written, if the file says so; otherwise null and the caller picks. */
export function guessDateOrder(values: Cell[]): DateOrder | null {
  for (const v of values) {
    const m = typeof v === 'string' ? /^(\d{1,2})[/.\-](\d{1,2})[/.\-]\d{2,4}$/.exec(v.trim()) : null;
    if (m && +m[1]! > 12) return 'DMY';
    if (m && +m[2]! > 12) return 'MDY';
  }
  return null;
}

const VACANT = /^(vacant|available|empty|unrented|free|not rented)$/i;
const YES = /^(y|yes|true|1|delinquent|arrears|overdue|past due)$/i;

export interface RentCheckInput { headers: string[]; rows: Cell[][]; mapping: Mapping; currency: Currency; dateOrder: DateOrder; today: IsoDate }
export interface TypeLine { type: string; units: number; belowMarket: number; addMonthly: number; gapMonthly: number }
export interface Opportunity { unit: string; type: string; current: number; proposed: number; delta: number }
export interface RentCheckResult {
  currency: Currency; rows: number; occupied: number; vacant: number; belowMarket: number; priced: number;
  /** The realistic figure: the sum of capped, rounded engine results with the Balanced preset. */
  addMonthly: number; addYearly: number; maxIncreasePct: number;
  /** Secondary: the full difference to the operator's own street rates, before any cap. */
  gapMonthly: number;
  byType: TypeLine[]; top: Opportunity[];
  skipped: { reason: SkipReason | 'NO_UNIT' | 'BAD_AMOUNT'; label: string; count: number }[];
  assumptions: string[]; occupancyKnown: boolean;
}
export type RentCheckProblem = { problem: string };

const SKIP_TEXT: Record<string, string> = {
  MISSING_DATA: 'missing a move-in date, rent or street rate', TOO_SOON_SINCE_MOVE_IN: 'moved in less than 6 months ago', TOO_SOON_SINCE_INCREASE: 'raised in the last 12 months',
  INCREASE_ALREADY_PENDING: 'increase already scheduled', OCCUPANCY_BELOW_FLOOR: 'size is less than 80% full', AT_OR_ABOVE_MARKET: 'already at or above your street rate',
  RISK_BAND_NOT_ALLOWED: 'likely to move out if raised', BELOW_MIN_INCREASE: 'increase would be too small', DELINQUENT: 'behind on payments',
  NO_UNIT: 'no unit label', BAD_AMOUNT: "rent we couldn't read",
};

export function runRentCheck(x: RentCheckInput): RentCheckResult | RentCheckProblem {
  const { mapping: m } = x;
  if (m.current_rent === undefined) return { problem: 'Choose which column holds the current rent.' };
  if (m.street_rate === undefined) return { problem: 'Choose which column holds your street or web rate. The check compares each rent with your own street rate.' };
  if (x.rows.length > LIMITS.maxRows) return { problem: `That file has ${x.rows.length.toLocaleString()} rows; the free check handles up to ${LIMITS.maxRows.toLocaleString()}.` };
  const get = (r: Cell[], f: Field) => (m[f] === undefined ? null : (r[m[f]!] ?? null));
  const str = (v: Cell) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());

  const settings = { ...applyPreset(defaultSettings(), 'balanced'), enabled: true, exclude_delinquent: m.delinquent !== undefined };
  const assumptions: string[] = [];
  const rows = x.rows.filter(r => r.some(c => c !== null && String(c).trim() !== ''));
  type Row = { unit: string; type: string; rent: number | null; street: number | null; vacant: boolean; raw: Cell[] };
  const parsed: Row[] = rows.map(r => {
    const rent = parseAmount(get(r, 'current_rent'), x.currency);
    const status = str(get(r, 'status'));
    return { unit: str(get(r, 'unit')), type: str(get(r, 'unit_type')) || 'All units', rent, street: parseAmount(get(r, 'street_rate'), x.currency), vacant: VACANT.test(status) || (status === '' && rent === null && str(get(r, 'current_rent')) === ''), raw: r };
  });
  const occupiedRows = parsed.filter(p => !p.vacant), vacantRows = parsed.filter(p => p.vacant);
  const occupancyKnown = vacantRows.length > 0;
  if (!occupancyKnown) assumptions.push("The file has no vacant units, so occupancy is unknown: I used a neutral occupancy and didn't check the occupancy floor.");
  if (m.delinquent === undefined) assumptions.push("There's no payment-status column, so nobody was left out for being behind on payments.");
  if (m.last_increase_date === undefined) assumptions.push("There's no last-increase column, so I couldn't check who was raised in the last 12 months.");
  if (m.move_in_date === undefined) assumptions.push('There are no move-in dates, so every tenant is skipped: the check needs them to apply the 6-month rule and judge move-out risk.');
  if (m.unit_type === undefined) assumptions.push('There is no size or type column, so all units are compared as one group.');
  assumptions.push('Each rent is compared with the street rate on its own row.');

  const counts = new Map<string, { occ: number; all: number }>();
  for (const p of parsed) { const c = counts.get(p.type) ?? { occ: 0, all: 0 }; c.all++; if (!p.vacant) c.occ++; counts.set(p.type, c); }
  const skipped = new Map<string, number>();
  const skip = (r: string) => skipped.set(r, (skipped.get(r) ?? 0) + 1);
  const byType = new Map<string, TypeLine>();
  const proposals: (Proposal & { unit: string; type: string })[] = [];
  let gap = 0, below = 0;
  occupiedRows.forEach((p, i) => {
    const line = byType.get(p.type) ?? { type: p.type, units: 0, belowMarket: 0, addMonthly: 0, gapMonthly: 0 };
    line.units++; byType.set(p.type, line);
    if (!p.unit) return skip('NO_UNIT');
    if (p.rent === null) return skip('BAD_AMOUNT');
    if (p.street !== null && p.street > p.rent) { below++; gap += p.street - p.rent; line.belowMarket++; line.gapMonthly += p.street - p.rent; }
    const last = m.last_increase_date === undefined ? null : parseDate(get(p.raw, 'last_increase_date'), x.dateOrder);
    const delinquentCell = str(get(p.raw, 'delinquent'));
    const c = counts.get(p.type)!;
    const input: LeaseInput = {
      leaseId: `row-${i}`, tenantId: `row-${i}`, unitId: p.unit, unitLabel: p.unit, siteId: 'file', unitTypeId: p.type,
      active: true, currency: x.currency, currentRent: p.rent, streetRate: p.street, streetCurrency: x.currency,
      moveInDate: m.move_in_date === undefined ? null : parseDate(get(p.raw, 'move_in_date'), x.dateOrder),
      // Billing day decides the date of an increase, not its size; the check gives no dates.
      billingDay: 1,
      delinquent: m.delinquent === undefined ? null : YES.test(delinquentCell), latePaymentLast6m: null, promoEndDate: null, onPromo: false,
      increaseDates: last && last <= x.today ? [last] : [], increasePending: !!last && last > x.today, held: false,
      occupied: c.occ, rentable: c.all, siteDataStale: false, occupancyUnknown: !occupancyKnown,
    };
    const r = priceLease(input, settings, x.today);
    if (r.kind === 'skip') return skip(r.reason);
    proposals.push({ ...r, unit: p.unit, type: p.type });
    line.addMonthly += r.delta;
  });
  const addMonthly = proposals.reduce((a, r) => a + r.delta, 0);
  return {
    currency: x.currency, rows: parsed.length, occupied: occupiedRows.length, vacant: vacantRows.length, belowMarket: below, priced: proposals.length,
    addMonthly, addYearly: addMonthly * 12, maxIncreasePct: settings.max_increase_pct, gapMonthly: gap,
    byType: [...byType.values()].sort((a, b) => b.addMonthly - a.addMonthly || a.type.localeCompare(b.type)),
    top: [...proposals].sort((a, b) => b.delta - a.delta || a.unit.localeCompare(b.unit, 'en', { numeric: true })).slice(0, 10)
      .map(p => ({ unit: p.unit, type: p.type, current: p.currentRent, proposed: p.proposedRent, delta: p.delta })),
    skipped: [...skipped].map(([reason, count]) => ({ reason: reason as SkipReason, label: SKIP_TEXT[reason] ?? reason.toLowerCase().replace(/_/g, ' '), count })).sort((a, b) => b.count - a.count),
    assumptions, occupancyKnown,
  };
}

/** What may be kept for an opt-in import: units, sizes, amounts and dates only. Never names or contact details. */
export interface KeptRow { unit: string; type: string; rent: number | null; street: number | null; moveIn: IsoDate | null; lastIncrease: IsoDate | null; vacant: boolean; delinquent: boolean | null }
export function keptRows(x: Omit<RentCheckInput, 'today'>): KeptRow[] {
  const m = x.mapping;
  const get = (r: Cell[], f: Field) => (m[f] === undefined ? null : (r[m[f]!] ?? null));
  const str = (v: Cell) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
  return x.rows.filter(r => r.some(c => c !== null && String(c).trim() !== '')).map(r => {
    const rent = parseAmount(get(r, 'current_rent'), x.currency), status = str(get(r, 'status'));
    return {
      unit: str(get(r, 'unit')), type: str(get(r, 'unit_type')) || 'All units', rent, street: parseAmount(get(r, 'street_rate'), x.currency),
      moveIn: m.move_in_date === undefined ? null : parseDate(get(r, 'move_in_date'), x.dateOrder),
      lastIncrease: m.last_increase_date === undefined ? null : parseDate(get(r, 'last_increase_date'), x.dateOrder),
      vacant: VACANT.test(status) || (status === '' && rent === null && str(get(r, 'current_rent')) === ''),
      delinquent: m.delinquent === undefined ? null : YES.test(str(get(r, 'delinquent'))),
    };
  }).filter(k => k.unit);
}

/** A small fictional rent roll for "Try with sample data". Deterministic; no personal details. */
export function sampleRentRoll(today: IsoDate): { headers: string[]; rows: Cell[][] } {
  const types: [string, number][] = [['5×5', 4500], ['5×10', 7500], ['10×10', 12900], ['10×15', 16500], ['10×20', 21000]];
  const rows: Cell[][] = [];
  let n = 100;
  for (const [type, street] of types) {
    for (let i = 0; i < 24; i++) {
      n++;
      const vacant = i % 11 === 10;
      const months = 4 + ((n * 7) % 50);
      const rent = Math.round((street * (0.72 + ((n * 13) % 30) / 100)) / 100) * 100;
      const raised = (n * 5) % 4 === 0 ? addMonths(today, -((n % 20) + 2)) : '';
      rows.push([String(n), type, vacant ? '' : (rent / 100).toFixed(2), (street / 100).toFixed(2), vacant ? '' : addMonths(today, -months), vacant ? '' : raised, vacant ? 'Vacant' : 'Occupied']);
    }
  }
  return { headers: ['Unit', 'Size', 'Current rent', 'Street rate', 'Move-in date', 'Last increase', 'Status'], rows };
}
export const TEMPLATE_CSV = 'Unit,Size,Current rent,Street rate,Move-in date,Last increase,Status,Behind on payments\n101,5×5,38.00,45.00,2022-03-14,2024-04-01,Occupied,No\n102,5×5,,45.00,,,Vacant,\n';
