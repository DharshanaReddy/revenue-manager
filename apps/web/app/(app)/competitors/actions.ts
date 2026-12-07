'use server';
import { revalidatePath } from 'next/cache';
import { parseMoney } from '@stowly/core';
import { parseCompetitors } from '@stowly/connectors';
import { addCompetitorPrice, getOrg, importCompetitorPrices, removeCompetitorPrice } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Res = { ok: boolean; text: string; values?: Record<string, string> } | null;
const done = (text: string): Res => { revalidatePath('/competitors'); revalidatePath('/street-rates'); return { ok: true, text }; };
const MAX_BYTES = 1_000_000;

export async function addAction(_: Res, f: FormData): Promise<Res> {
  const values = Object.fromEntries(['unitTypeId', 'competitor', 'description', 'price', 'seenOn', 'source'].map(k => [k, String(f.get(k) ?? '')]));
  try {
    await asMember(async c => {
      const price = parseMoney(values.price!, (await getOrg(c)).currency);
      if (price === null) throw new Error('INVALID_AMOUNT');
      await addCompetitorPrice(c, { unitTypeId: values.unitTypeId!, competitor: values.competitor!, description: values.description, price, seenOn: values.seenOn!, source: values.source! });
    });
    return done('Saved.');
  } catch (e) { return { ok: false, text: e instanceof Error && e.message === 'INVALID_AMOUNT' ? 'Enter the price like 95 or 95.00.' : message(e), values }; }
}
export async function removeAction(_: Res, f: FormData): Promise<Res> {
  try { await asMember(c => removeCompetitorPrice(c, String(f.get('id')))); return done('Removed.'); } catch (e) { return { ok: false, text: message(e) }; }
}
export async function importAction(_: Res, f: FormData): Promise<Res> {
  const file = f.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: false, text: 'Choose a CSV file.' };
  if (file.size > MAX_BYTES) return { ok: false, text: 'The file is over 1 MB.' };
  try {
    const r = await asMember(async c => {
      const parsed = parseCompetitors(await file.text(), (await getOrg(c)).currency);
      if (parsed.errors.length) return { added: 0, errors: parsed.errors.map(e => ({ row: e.row, message: e.message })) };
      return importCompetitorPrices(c, parsed.data);
    });
    if (r.errors.length) return { ok: false, text: `Nothing was saved. ${r.errors.slice(0, 5).map(e => `Row ${e.row}: ${e.message}`).join('. ')}${r.errors.length > 5 ? ` (and ${r.errors.length - 5} more)` : ''}.` };
    return done(`${r.added} price${r.added === 1 ? '' : 's'} saved.`);
  } catch (e) { return { ok: false, text: message(e) }; }
}
