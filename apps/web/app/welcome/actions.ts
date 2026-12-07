'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { CURRENCIES, type KeptRow } from '@stowly/core';
import { withOrg } from '@stowly/db';
import { createBusiness, importRentCheck, isWorkflowError, startRun } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { chooseOrg, viewer } from '@/lib/session.ts';
import { limits } from '@/lib/limits.ts';

const LOCALE: Record<string, string> = { GBP: 'en-GB', USD: 'en-US', EUR: 'en-IE', CAD: 'en-CA', AUD: 'en-AU', NZD: 'en-NZ', JPY: 'ja-JP' };
const Business = z.object({
  name: z.string().trim().min(1).max(120), currency: z.enum(CURRENCIES), siteName: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(300),
  timeZone: z.string().min(1).max(60), jurisdiction: z.string().trim().min(2).max(60), contact: z.string().trim().min(3).max(200),
});

async function newUser() {
  const v = await viewer();
  if (!v) redirect('/sign-in');
  if (!v.twoFactor) redirect('/setup-2fa');
  return v;
}

export async function createBusinessAction(_: string | null, f: FormData): Promise<string | null> {
  const v = await newUser();
  if (v.memberships.length && f.get('another') !== '1') redirect('/chat');
  if (!limits().signUp.take(v.userId)) return 'Too many tries. Wait a while.';
  const p = Business.safeParse(Object.fromEntries([...f].filter(([k]) => k !== 'another')));
  if (!p.success) return `Check ${p.error.issues.map(i => i.path.join('.')).join(', ')}.`;
  const { db } = await app();
  try { await chooseOrg(await createBusiness(db, v.userId, { ...p.data, locale: LOCALE[p.data.currency] ?? 'en-GB' }, new Date())); } catch (e) { if (isWorkflowError(e)) return e.message; throw e; }
  return null;
}

const Kept = z.array(z.strictObject({
  unit: z.string().min(1).max(60), type: z.string().min(1).max(60), rent: z.number().int().positive().nullable(), street: z.number().int().positive().nullable(),
  moveIn: z.iso.date().nullable(), lastIncrease: z.iso.date().nullable(), vacant: z.boolean(), delinquent: z.boolean().nullable(),
})).min(1).max(20_000);

/** Imports the rows the visitor chose to keep from the rent check, then makes a first plan in shadow mode. */
export async function importKeptAction(payload: { rows: KeptRow[]; billing: 'first' | 'move_in' | 'unknown'; arrears: 'from_file' | 'none' | 'unsure' }): Promise<string | null> {
  const v = await newUser();
  const m = v.memberships[0];
  if (!m) return 'Add your business first.';
  const rows = Kept.safeParse(payload.rows);
  if (!rows.success) return 'The kept rows look damaged. Run the rent check again.';
  const { db } = await app();
  try {
    await withOrg(db, m.orgId, async o => {
      const c = { o, actor: { kind: 'user' as const, userId: v.userId }, now: new Date() };
      await importRentCheck(c, { rows: rows.data, billing: payload.billing, arrears: payload.arrears });
      await startRun(c, 'manual');
    });
  } catch (e) { if (isWorkflowError(e)) return e.message; throw e; }
  return null;
}
