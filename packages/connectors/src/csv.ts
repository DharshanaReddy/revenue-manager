import Papa from 'papaparse';
import { isIsoDate, parseMoney, type Currency } from '@stowly/core';
import type { LeaseRow, RateRow, UnitRow, UnitTypeRow } from './types.ts';

export const TEMPLATES = {
  units: ['site_id', 'unit_id', 'unit_label', 'unit_type', 'status', 'street_rate', 'area'],
  leases: ['site_id', 'lease_id', 'unit_id', 'tenant_id', 'tenant_name', 'email', 'postal_address', 'move_in_date', 'move_out_date', 'current_rent', 'billing_day', 'status', 'on_promo', 'promo_end_date', 'delinquent', 'late_payment_last_6m', 'balance_due', 'past_due_since'],
  rate_history: ['site_id', 'lease_id', 'old_rent', 'new_rent', 'effective_date'],
  competitors: ['site_id', 'unit_type', 'competitor', 'description', 'price', 'seen_on', 'source'],
} as const;
export type CsvKind = keyof typeof TEMPLATES;
const OPTIONAL_COLUMNS = new Set(['area', 'late_payment_last_6m', 'email', 'postal_address', 'move_out_date', 'promo_end_date', 'on_promo', 'description', 'balance_due', 'past_due_since']);

export interface RowError { row: number; column: string; message: string }
export interface Parsed<T> { data: T; errors: RowError[] }
type Cells = Record<string, string>;
const MAX_ROWS = 100_000;

class Reader {
  errors: RowError[] = [];
  row = 0;
  cells: Cells = {};
  private currency: Currency;
  constructor(currency: Currency) { this.currency = currency; }
  private err(column: string, message: string): null { this.errors.push({ row: this.row, column, message }); return null; }
  text(c: string): string | null { return this.cells[c]?.trim() || null; }
  need(c: string): string { return this.text(c) ?? (this.err(c, `${c} is required`), ''); }
  money(c: string): number | null {
    const t = this.text(c);
    if (t === null) return null;
    return parseMoney(t, this.currency) ?? this.err(c, `"${t}" is not a ${this.currency} amount (use 95 or 95.00)`);
  }
  needMoney(c: string): number { this.need(c); return this.money(c) ?? 0; }
  date(c: string): string | null {
    const t = this.text(c);
    if (t === null) return null;
    return isIsoDate(t) ? t : this.err(c, `"${t}" is not a date (use YYYY-MM-DD)`);
  }
  needDate(c: string): string { this.need(c); return this.date(c) ?? ''; }
  bool(c: string): boolean | null {
    const t = this.text(c)?.toLowerCase();
    if (t === undefined) return null;
    if (['yes', 'true', '1', 'y'].includes(t)) return true;
    if (['no', 'false', '0', 'n'].includes(t)) return false;
    return this.err(c, `"${t}" must be yes or no`);
  }
  int(c: string, lo: number, hi: number): number | null {
    const t = this.text(c);
    if (t === null) return null;
    return /^\d+$/.test(t) && +t >= lo && +t <= hi ? +t : this.err(c, `"${t}" must be a whole number from ${lo} to ${hi}`);
  }
  oneOf<T extends string>(c: string, values: readonly T[]): T {
    const t = this.need(c).toLowerCase() as T;
    if (t && !values.includes(t)) this.err(c, `"${t}" must be one of ${values.join(', ')}`);
    return t;
  }
  unique(seen: Set<string>, key: string, column: string): void {
    if (seen.has(key)) this.err(column, 'Duplicate row'); else seen.add(key);
  }
  conflict(column: string, message: string): void { this.err(column, message); }
}

function read(kind: CsvKind, text: string, currency: Currency, each: (r: Reader) => void): RowError[] {
  const p = Papa.parse<Cells>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim().toLowerCase() });
  const missing = TEMPLATES[kind].filter(c => !p.meta.fields?.includes(c) && !OPTIONAL_COLUMNS.has(c));
  if (missing.length) return [{ row: 1, column: missing.join(', '), message: `Missing column(s): ${missing.join(', ')}` }];
  if (p.data.length === 0) return [{ row: 1, column: '', message: 'The file has no rows' }];
  if (p.data.length > MAX_ROWS) return [{ row: 1, column: '', message: `More than ${MAX_ROWS} rows` }];
  const r = new Reader(currency);
  for (const e of p.errors) r.errors.push({ row: (e.row ?? -1) + 2, column: '', message: e.message });
  p.data.forEach((cells, i) => { r.row = i + 2; r.cells = cells; each(r); });
  return r.errors;
}

export function parseUnits(text: string, currency: Currency): Parsed<{ units: UnitRow[]; types: UnitTypeRow[] }> {
  const units: UnitRow[] = [], types = new Map<string, UnitTypeRow>(), seen = new Set<string>();
  const errors = read('units', text, currency, r => {
    const siteId = r.need('site_id'), unitId = r.need('unit_id'), unitType = r.need('unit_type');
    r.unique(seen, JSON.stringify([siteId, unitId]), 'unit_id');
    units.push({ siteId, unitId, label: r.need('unit_label'), unitType, status: r.oneOf('status', ['occupied', 'vacant', 'out_of_service'] as const) });
    const streetRate = r.money('street_rate'), key = JSON.stringify([siteId, unitType]), prev = types.get(key);
    if (!prev) types.set(key, { siteId, label: unitType, streetRate, area: r.text('area') });
    else if (prev.streetRate === null) prev.streetRate = streetRate;
    else if (streetRate !== null && prev.streetRate !== streetRate) r.conflict('street_rate', `Different street rates for "${unitType}" at this site; use one per unit type`);
  });
  return { data: { units, types: [...types.values()] }, errors };
}

export function parseLeases(text: string, currency: Currency): Parsed<LeaseRow[]> {
  const data: LeaseRow[] = [], seen = new Set<string>();
  const errors = read('leases', text, currency, r => {
    const siteId = r.need('site_id'), leaseId = r.need('lease_id');
    r.unique(seen, JSON.stringify([siteId, leaseId]), 'lease_id');
    const row: LeaseRow = {
      siteId, leaseId, unitId: r.need('unit_id'), tenantId: r.need('tenant_id'), tenantName: r.need('tenant_name'), email: r.text('email'), postalAddress: r.text('postal_address'),
      moveInDate: r.date('move_in_date'), moveOutDate: r.date('move_out_date'), currentRent: r.money('current_rent'), billingDay: r.int('billing_day', 1, 31),
      status: r.oneOf('status', ['active', 'ended'] as const), onPromo: r.bool('on_promo') ?? false, promoEndDate: r.date('promo_end_date'),
      delinquent: r.bool('delinquent'), latePaymentLast6m: r.bool('late_payment_last_6m'),
      balanceDue: r.money('balance_due'), pastDueSince: r.date('past_due_since'),
    };
    if (row.balanceDue != null && row.balanceDue < 0) r.conflict('balance_due', 'balance_due must not be negative (leave it empty for none)');
    if (row.balanceDue && !row.pastDueSince) r.conflict('past_due_since', 'past_due_since is required when balance_due is above zero');
    if (row.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email)) r.conflict('email', 'Not a valid email address');
    if (row.status === 'ended' && !row.moveOutDate) r.conflict('move_out_date', 'move_out_date is required when status is ended');
    if (row.moveInDate && row.moveOutDate && row.moveOutDate < row.moveInDate) r.conflict('move_out_date', 'move_out_date is before move_in_date');
    data.push(row);
  });
  return { data, errors };
}

export function parseRateHistory(text: string, currency: Currency): Parsed<RateRow[]> {
  const data: RateRow[] = [];
  const errors = read('rate_history', text, currency, r => {
    data.push({ siteId: r.need('site_id'), leaseId: r.need('lease_id'), oldRent: r.needMoney('old_rent'), newRent: r.needMoney('new_rent'), effectiveDate: r.needDate('effective_date') });
  });
  return { data, errors };
}

/** A competitor's price (D45). Every row needs a source and the date it was seen; nothing is filled in. */
export interface CompetitorRow { siteId: string; unitType: string; competitor: string; description: string; price: number; seenOn: string; source: string }
export function parseCompetitors(text: string, currency: Currency): Parsed<CompetitorRow[]> {
  const data: CompetitorRow[] = [];
  const errors = read('competitors', text, currency, r => {
    const row = { siteId: r.need('site_id'), unitType: r.need('unit_type'), competitor: r.need('competitor'), description: r.text('description') ?? '', price: r.needMoney('price'), seenOn: r.needDate('seen_on'), source: r.need('source') };
    if (row.price <= 0 && r.text('price')) r.conflict('price', 'price must be above zero');
    if (row.competitor.length > 120 || row.source.length > 500 || row.description.length > 200) r.conflict('competitor', 'Text is too long');
    data.push(row);
  });
  return { data, errors };
}

/** Quotes cells and neutralizes spreadsheet formulas. */
export function toCsv(rows: Record<string, string | number>[]): string {
  return Papa.unparse(rows, { escapeFormulae: true });
}
