'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { parseMoney, type Settings } from '@stowly/core';
import { chat } from '@stowly/db';
import { confirmLink, startLink } from '@stowly/conversation';
import { changeMode, getOrg, pause, resume, updateSettings } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { asMember, message, requireMember } from '@/lib/session.ts';

export type Result = { ok: boolean; text: string } | null;
const fail = (e: unknown): Result => ({ ok: false, text: e instanceof z.ZodError ? `Check ${e.issues.map(i => i.path.join('.')).join(', ')}: ${e.issues[0]?.message}` : message(e) });
const num = (f: FormData, k: string) => Number(f.get(k));

/** Owner only (checked by the workflow). Values are validated by the same strict schema the engine uses. */
export async function saveLimitsAction(_: Result, f: FormData): Promise<Result> {
  try {
    await asMember(async c => {
      const { currency } = await getOrg(c);
      const money = (k: string) => { const v = String(f.get(k) ?? '').trim(); if (!v) return null; const m = parseMoney(v, currency); if (m === null) throw new z.ZodError([{ code: 'custom', path: [k], message: 'Enter an amount like 5.00', input: v }]); return m; };
      const bands = f.getAll('band').map(String) as Settings['risk_bands_allowed'];
      const patch: Partial<Settings> = {
        max_increase_pct: num(f, 'max_increase_pct'), gap_capture_pct: num(f, 'gap_capture_pct'), occupancy_floor_pct: num(f, 'occupancy_floor_pct'),
        holdout_pct: num(f, 'holdout_pct'), approval_expiry_days: num(f, 'approval_expiry_days'), stale_after_days: num(f, 'stale_after_days'),
        min_months_since_move_in: num(f, 'min_months_since_move_in'), min_months_between_increases: num(f, 'min_months_between_increases'),
        min_increase_amount: money('min_increase_amount') ?? 0, max_increase_amount: money('max_increase_amount'),
        price_format: String(f.get('price_format')) as Settings['price_format'], risk_bands_allowed: bands,
        exclude_delinquent: f.get('exclude_delinquent') === 'on', exclude_on_active_promo: f.get('exclude_on_active_promo') === 'on', align_to_billing_date: f.get('align_to_billing_date') === 'on',
      };
      await updateSettings(c, patch);
    });
    revalidatePath('/settings');
    return { ok: true, text: 'Saved. The next plan uses these limits.' };
  } catch (e) { return fail(e); }
}

export async function modeAction(_: Result, f: FormData): Promise<Result> {
  try {
    const mode = z.enum(['shadow', 'approve_all', 'auto_within_guardrails']).parse(f.get('mode'));
    await asMember(c => changeMode(c, mode, String(f.get('typed') ?? '')));
    revalidatePath('/', 'layout');
    return { ok: true, text: 'Mode changed.' };
  } catch (e) { return fail(e); }
}
export async function pauseAction(_: Result, f: FormData): Promise<Result> {
  try {
    if (f.get('do') === 'pause') { const r = await asMember(c => pause(c)); revalidatePath('/', 'layout'); return { ok: true, text: `Paused.${r.held ? ` ${r.held} approved increases are on hold.` : ''}` }; }
    const held = f.get('held') === 'cancel' ? 'cancel' : 'keep';
    const r = await asMember(c => resume(c, held));
    revalidatePath('/', 'layout');
    return { ok: true, text: `Resumed.${r.invalidated ? ` ${r.invalidated} passed their date while paused and were dropped.` : ''}${r.cancelled ? ` ${r.cancelled} cancelled.` : ''}` };
  } catch (e) { return fail(e); }
}

const Pref = z.object({ channel: z.enum(['in_app', 'email', 'whatsapp', 'sms']), timeZone: z.string().refine(tz => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown time zone'), quietStart: z.string().regex(/^\d\d:\d\d$/), quietEnd: z.string().regex(/^\d\d:\d\d$/) });
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
/** Each person's own preference. */
export async function prefAction(_: Result, f: FormData): Promise<Result> {
  try {
    const p = Pref.parse(Object.fromEntries(f));
    await asMember(async (c, m) => {
      const row = { orgId: m.orgId, userId: m.userId, channel: p.channel, timeZone: p.timeZone, quietStart: mins(p.quietStart) % 1440, quietEnd: mins(p.quietEnd) % 1440, updatedAt: c.now };
      await c.o.tx.insert(chat.ownerPreference).values(row).onConflictDoUpdate({ target: [chat.ownerPreference.orgId, chat.ownerPreference.userId], set: row });
    });
    revalidatePath('/settings');
    return { ok: true, text: 'Saved.' };
  } catch (e) { return fail(e); }
}

const CHANNEL_NAME = { whatsapp: 'WhatsApp', sms: 'Text messaging', email: 'Email' } as const;
const linkChannel = (f: FormData) => { const v = f.get('channel'); return v === 'email' ? 'email' : v === 'sms' ? 'sms' : 'whatsapp'; };
/**
 * Starts linking a WhatsApp or text-message number. The code must reach the person through that number, proving they hold it.
 * No WhatsApp provider is connected yet, so in development the code is printed in the server log.
 */
export async function linkStartAction(_: Result, f: FormData): Promise<Result> {
  try {
    const m = await requireMember();
    const { db } = await app();
    const channel = linkChannel(f);
    const code = await startLink(db, { orgId: m.orgId, userId: m.userId, now: new Date() }, channel, String(f.get('address') ?? ''));
    if (process.env.NODE_ENV === 'production') return { ok: false, text: `${CHANNEL_NAME[channel]} isn't connected yet, so we can't send the code.` };
    console.info(`[dev] ${channel} link code for ${m.email}: ${code}`);
    return { ok: true, text: 'We sent a 6-digit code. Enter it below. (Development: the code is in the server log.)' };
  } catch (e) { return fail(e); }
}
export async function linkConfirmAction(_: Result, f: FormData): Promise<Result> {
  try {
    const m = await requireMember();
    const { db } = await app();
    const channel = linkChannel(f);
    const ok = await confirmLink(db, { channel, address: String(f.get('address') ?? ''), orgId: m.orgId, userId: m.userId, code: String(f.get('code') ?? '').trim(), now: new Date() });
    revalidatePath('/settings');
    return ok ? { ok: true, text: 'Linked. You can now message me from there.' } : { ok: false, text: 'That code is wrong or has expired. Ask for a new one.' };
  } catch (e) { return fail(e); }
}

/** Owner only: months never to start an increase in at one site (e.g. student move-out season). */
export async function blackoutAction(_: Result, f: FormData): Promise<Result> {
  try {
    const months = f.getAll('month').map(Number).filter(m => Number.isInteger(m) && m >= 1 && m <= 12);
    await asMember(c => updateSettings(c, { blackout_months: months }, String(f.get('siteId'))));
    revalidatePath('/settings');
    return { ok: true, text: 'Saved. The next plan uses this.' };
  } catch (e) { return fail(e); }
}
