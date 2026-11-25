import { DateTime } from 'luxon';
/** Calendar dates are ISO strings (YYYY-MM-DD) with no time zone. Instants are UTC Dates. */
export type IsoDate = string;

export const isIsoDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && DateTime.fromISO(s, { zone: 'utc' }).isValid;
function d(s: IsoDate): DateTime<true> {
  const v = DateTime.fromISO(s, { zone: 'utc' });
  if (!isIsoDate(s) || !v.isValid) throw new Error(`Invalid date: ${s}`);
  return v as DateTime<true>;
}
export const addDays = (s: IsoDate, n: number): IsoDate => d(s).plus({ days: n }).toISODate();
export const addMonths = (s: IsoDate, n: number): IsoDate => d(s).plus({ months: n }).toISODate();
/** True once `months` full calendar months have passed. Jan 31 + 1 month is the last day of February. */
export const monthsElapsed = (from: IsoDate, today: IsoDate, months: number): boolean => addMonths(from, months) <= today;

export const isTimeZone = (z: string): boolean => DateTime.utc().setZone(z).isValid;
export function localDate(instant: Date, zone: string): IsoDate {
  const v = DateTime.fromJSDate(instant, { zone });
  if (!v.isValid) throw new Error(`Invalid time zone: ${zone}`);
  return v.toISODate()!;
}

/** D24: billing days 29-31 fall on the last day of shorter months. First billing date >= `from`. */
export function nextBillingDate(from: IsoDate, billingDay: number): IsoDate {
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) throw new Error('billingDay must be 1-31');
  for (let i = 0; i < 2; i++) {
    const m = d(from).startOf('month').plus({ months: i });
    const c = m.set({ day: Math.min(billingDay, m.daysInMonth) }).toISODate();
    if (c >= from) return c;
  }
  throw new Error('unreachable');
}

export function effectiveDate(a: { noticeDate: IsoDate; noticeDays: number; billingDay: number; align: boolean }): IsoDate {
  if (!Number.isInteger(a.noticeDays) || a.noticeDays < 1) throw new Error('noticeDays must be a positive integer');
  const earliest = addDays(a.noticeDate, a.noticeDays);
  return a.align ? nextBillingDate(earliest, a.billingDay) : earliest;
}

/** D19: next local weekday at 09:00, always at least 2 hours after approval. Public holidays are not modeled. */
export function noticeSendAt(approvedAt: Date, zone: string): Date {
  let t = DateTime.fromJSDate(approvedAt, { zone }).plus({ days: 1 }).set({ hour: 9, minute: 0, second: 0, millisecond: 0 });
  if (!t.isValid) throw new Error(`Invalid time zone: ${zone}`);
  while (t.weekday > 5 || t.toMillis() < approvedAt.getTime() + 2 * 3600_000) t = t.plus({ days: 1 });
  return t.toJSDate();
}
/** ISO week key, the weekly run period. */
export const isoWeek = (s: IsoDate): string => d(s).toFormat("kkkk-'W'WW");
