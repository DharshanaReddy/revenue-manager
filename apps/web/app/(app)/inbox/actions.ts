'use server';
import { revalidatePath } from 'next/cache';
import { formatMoney, parseMoney } from '@stowly/core';
import { approve, editAmount, getOrg, reject, runWhatIf, startRun, updateSettings } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Result = { ok: boolean; text: string } | null;
const ids = (f: FormData) => f.getAll('id').map(String).filter(x => /^[\w-]{1,64}$/.test(x)).slice(0, 1000);

/** The same workflow functions the chat uses. Each checks the signed-in user's role itself. */
export async function approveAction(_: Result, f: FormData): Promise<Result> {
  try {
    const r = await asMember(c => approve(c, ids(f)));
    revalidatePath('/inbox');
    const done = r.changed.length + r.alreadyDone.length;
    return { ok: true, text: `Approved ${done}.${r.refused.length ? ` ${r.refused.length} had already changed and were left alone.` : ''}` };
  } catch (e) { return { ok: false, text: message(e) }; }
}
export async function rejectAction(_: Result, f: FormData): Promise<Result> {
  try {
    const reason = String(f.get('reason') ?? '').trim().slice(0, 200) || undefined;
    const r = await asMember(c => reject(c, ids(f), reason));
    revalidatePath('/inbox');
    return { ok: true, text: `Skipped ${r.changed.length + r.alreadyDone.length}.` };
  } catch (e) { return { ok: false, text: message(e) }; }
}
export async function editAction(_: Result, f: FormData): Promise<Result> {
  try {
    const out = await asMember(async c => {
      const org = await getOrg(c);
      const v = parseMoney(String(f.get('rent') ?? '').replace(/^[£$€]/, ''), org.currency);
      if (v === null) return { ok: false, text: 'Enter the new monthly rent, for example 104.00.' };
      const r = await editAmount(c, String(f.get('id')), v);
      return { ok: true, text: `Set to ${formatMoney(r.proposedRent, org.currency, org.locale)} and approved.` };
    });
    revalidatePath('/inbox');
    return out;
  } catch (e) { return { ok: false, text: message(e) }; }
}

export interface WhatIfView { count: number; extra: number; low: number; high: number; moveOuts: number; nowCount: number; nowExtra: number; currency: string; locale: string }
export interface Tried { max: number; gap: number; floor: number; bands: ('low' | 'medium' | 'high')[] }

/** Every value is required, so what is priced is exactly what is shown and later saved. */
function readTried(f: FormData): Tried | string {
  const n = (k: string) => { const raw = String(f.get(k) ?? '').trim(), v = Number(raw); return raw && Number.isFinite(v) ? v : null; };
  const max = n('max'), gap = n('gap'), floor = n('floor');
  const bands = (['low', 'medium', 'high'] as const).filter(b => f.getAll('band').includes(b));
  if (max === null || gap === null || floor === null) return 'Fill in every value.';
  if (!bands.length) return 'Pick at least one risk level.';
  return { max, gap, floor, bands };
}
const patchOf = (t: Tried) => ({ max_increase_pct: t.max, gap_capture_pct: t.gap, occupancy_floor_pct: t.floor, risk_bands_allowed: t.bands });
const outOfRange = (e: unknown) => e instanceof Error && e.name === 'ZodError';

/** Read-only: prices everything again with the changed settings and compares. Nothing is saved. */
export async function whatIfAction(_: { view?: WhatIfView; tried?: Tried; error?: string } | null, f: FormData): Promise<{ view?: WhatIfView; tried?: Tried; error?: string }> {
  const tried = readTried(f);
  if (typeof tried === 'string') return { error: tried };
  try {
    return { tried, view: await asMember(async c => {
      const org = await getOrg(c);
      const now = await runWhatIf(c, {}), alt = await runWhatIf(c, patchOf(tried));
      return { count: alt.forecast.count, extra: alt.forecast.extraMonthly.expected, low: alt.forecast.extraMonthly.p10, high: alt.forecast.extraMonthly.p90, moveOuts: alt.forecast.moveOuts.expected, nowCount: now.forecast.count, nowExtra: now.forecast.extraMonthly.expected, currency: org.currency, locale: org.locale };
    }) };
  } catch (e) { return { error: outOfRange(e) ? 'One of those values is out of range.' : message(e) }; }
}
/** Owner only: saves the settings and makes a new plan, replacing the one waiting. */
export async function applyWhatIfAction(_: Result, f: FormData): Promise<Result> {
  const tried = readTried(f);
  if (typeof tried === 'string') return { ok: false, text: tried };
  try {
    await asMember(async c => { await updateSettings(c, patchOf(tried)); await startRun(c, 'manual'); });
    revalidatePath('/inbox');
    return { ok: true, text: `Saved a ${tried.max}% limit. Here is the new plan.` };
  } catch (e) { return { ok: false, text: outOfRange(e) ? 'One of those values is out of range.' : message(e) }; }
}
