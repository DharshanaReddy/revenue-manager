'use server';
import { revalidatePath } from 'next/cache';
import { parseMoney } from '@stowly/core';
import { decideStreet, enableStreetPricing, getOrg, setStreetLimits, startStreetPlan } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Res = { ok: boolean; text: string } | null;
const done = (text: string): Res => { revalidatePath('/street-rates'); return { ok: true, text }; };

export async function enableAction(): Promise<Res> {
  try { await asMember(async c => { await enableStreetPricing(c); await startStreetPlan(c, 'manual'); }); return done('Switched on. Here are this week’s suggestions.'); } catch (e) { return { ok: false, text: message(e) }; }
}
export async function decideAction(_: Res, f: FormData): Promise<Res> {
  try {
    const approve = f.get('do') === 'approve';
    const n = await asMember(c => decideStreet(c, f.getAll('id').map(String), approve));
    return done(`${n} ${approve ? 'approved: they’ll be updated in your system, or you’ll get a task' : 'skipped'}.`);
  } catch (e) { return { ok: false, text: message(e) }; }
}
export async function limitsAction(_: Res, f: FormData): Promise<Res> {
  try {
    await asMember(async c => {
      const { currency } = await getOrg(c);
      const min = parseMoney(String(f.get('min') ?? ''), currency), max = parseMoney(String(f.get('max') ?? ''), currency);
      if (min === null || max === null) throw new Error('INVALID_AMOUNT');
      await setStreetLimits(c, String(f.get('unitTypeId')), min, max);
    });
    return done('Limits saved.');
  } catch (e) { return { ok: false, text: e instanceof Error && e.message === 'INVALID_AMOUNT' ? 'Enter amounts like 120.00.' : message(e) }; }
}
