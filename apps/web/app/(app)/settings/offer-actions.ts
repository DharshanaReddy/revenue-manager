'use server';
import { revalidatePath } from 'next/cache';
import { setOfferSettings } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export interface OfferForm { enabled: boolean; prepayMonths: number | null; prepayKeepPct: number | null; moveEnabled: boolean }
/** On failure the submitted values come back, so the form shows what was typed. */
export type OfferRes = { ok: boolean; text: string; values?: OfferForm } | null;

/** Owner only (checked by the workflow). Empty prepay fields mean no prepay offer. */
export async function saveOffersAction(_: OfferRes, f: FormData): Promise<OfferRes> {
  const opt = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v ? Number(v) : null; };
  const values: OfferForm = { enabled: f.get('enabled') === 'on', prepayMonths: opt('months'), prepayKeepPct: opt('keep'), moveEnabled: f.get('move') === 'on' };
  try {
    await asMember(c => setOfferSettings(c, values));
    revalidatePath('/settings');
    return { ok: true, text: 'Saved.' };
  } catch (e) { return { ok: false, text: message(e), values }; }
}
