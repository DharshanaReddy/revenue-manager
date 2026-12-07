'use server';
import { revalidatePath } from 'next/cache';
import { isIsoDate } from '@stowly/core';
import { parseLeases, parseRateHistory, parseUnits, type RowError } from '@stowly/connectors';
import { confirmNoticePeriod, createSite, getOrg, importData, saveTemplate, startRun, updateSettings, type ImportData } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Res = { ok: boolean; text: string; errors?: string[]; values?: Record<string, string> } | null;
const done = (text: string): Res => { revalidatePath('/setup'); revalidatePath('/settings'); return { ok: true, text }; };
const str = (f: FormData, k: string) => String(f.get(k) ?? '');
/** Matches the server-action body limit in next.config.ts, less room for the other fields. */
const MAX_BYTES = 8_000_000;

export async function addSiteAction(_: Res, f: FormData): Promise<Res> {
  const values = Object.fromEntries(['externalId', 'name', 'address', 'timeZone', 'jurisdiction', 'contact'].map(k => [k, str(f, k).trim()]));
  try {
    if (!/^[A-Za-z0-9._-]{1,60}$/.test(values.externalId!)) throw new Error('BAD_ID');
    await asMember(c => createSite(c, { externalId: values.externalId!, name: values.name!, address: values.address!, timeZone: values.timeZone!, jurisdiction: values.jurisdiction!, contact: values.contact! }));
    return done(`Added ${values.name}.`);
  } catch (e) {
    const dup = e instanceof Error && /unique|duplicate/i.test(e.message);
    return { ok: false, text: e instanceof Error && e.message === 'BAD_ID' ? 'The site ID can use letters, numbers, dots, dashes and underscores (up to 60).' : dup ? 'You already have a site with that ID.' : message(e), values };
  }
}

export async function noticeAction(_: Res, f: FormData): Promise<Res> {
  try {
    await asMember(c => confirmNoticePeriod(c, str(f, 'siteId'), Number(str(f, 'days')), f.get('ack') === 'on'));
    return done('Notice period confirmed.');
  } catch (e) { return { ok: false, text: message(e) }; }
}

export async function wordingAction(_: Res, f: FormData): Promise<Res> {
  const kind = str(f, 'kind');
  if (kind !== 'increase' && kind !== 'correction') return { ok: false, text: 'Unknown letter type.' };
  try {
    const v = await asMember(c => saveTemplate(c, { jurisdiction: str(f, 'jurisdiction'), kind, subject: str(f, 'subject'), greeting: str(f, 'greeting'), closing: str(f, 'closing'), requiredWording: str(f, 'requiredWording') }));
    return done(`Saved as version ${v}.`);
  } catch (e) { return { ok: false, text: message(e) }; }
}

/** The data date can't be in the future; a past date counts as the end of that day (UTC), or now if that's sooner. */
function asOf(day: string, now: Date): Date | null {
  if (!isIsoDate(day)) return null;
  const end = new Date(`${day}T23:59:59Z`);
  return end > now ? now : end;
}
const fmt = (name: string, errs: RowError[]) => errs.map(e => `${name}, row ${e.row}${e.column ? ` (${e.column})` : ''}: ${e.message}`);

/** Units, leases and rate history in one go. Any problem in any file saves nothing (D22). */
export async function uploadAction(_: Res, f: FormData): Promise<Res> {
  const files = (['units', 'leases', 'history'] as const).map(k => [k, f.get(k)] as const).filter((x): x is readonly [typeof x[0], File] => x[1] instanceof File && x[1].size > 0);
  if (!files.length) return { ok: false, text: 'Choose at least one CSV file.' };
  if (files.some(([, x]) => x.size > MAX_BYTES)) return { ok: false, text: 'Each file must be under 8 MB. Split a large file by site.' };
  try {
    const r = await asMember(async c => {
      const dataAsOf = asOf(str(f, 'asOf'), c.now);
      if (!dataAsOf) return { errors: ['Enter the date the files were exported.'] };
      const cur = (await getOrg(c)).currency, d: ImportData = { dataAsOf }, errors: string[] = [];
      for (const [k, file] of files) {
        const text = await file.text();
        if (k === 'units') { const p = parseUnits(text, cur); errors.push(...fmt('Units', p.errors)); d.units = p.data.units; d.types = p.data.types; }
        if (k === 'leases') { const p = parseLeases(text, cur); errors.push(...fmt('Leases', p.errors)); d.leases = p.data; }
        if (k === 'history') { const p = parseRateHistory(text, cur); errors.push(...fmt('Rate history', p.errors)); d.history = p.data; }
      }
      if (errors.length) return { errors };
      const out = await importData(c, d);
      return { errors: [], missing: out.missingLeases.length, counts: { units: d.units?.length ?? 0, leases: d.leases?.length ?? 0, history: d.history?.length ?? 0 } };
    });
    if (r.errors.length) return { ok: false, text: `Nothing was saved. ${r.errors.length} problem${r.errors.length === 1 ? '' : 's'}:`, errors: r.errors.slice(0, 50) };
    const n = r.counts!;
    const parts = [n.units && `${n.units} units`, n.leases && `${n.leases} leases`, n.history && `${n.history} past rent changes`].filter(Boolean).join(', ');
    return done(`Imported ${parts}.${r.missing ? ` ${r.missing} active lease${r.missing === 1 ? ' was' : 's were'} not in the file and ${r.missing === 1 ? 'is' : 'are'} marked “missing”, not moved out. Check them.` : ''}`);
  } catch (e) { return { ok: false, text: `Nothing was saved. ${message(e)}` }; }
}

/** Owner only. Plans can then be made; in shadow mode nothing reaches tenants. */
export async function switchOnAction(): Promise<Res> {
  try { await asMember(c => updateSettings(c, { enabled: true })); return done('Switched on. You can make a plan now.'); } catch (e) { return { ok: false, text: message(e) }; }
}

export async function planAction(): Promise<Res> {
  try {
    const r = await asMember(c => startRun(c, 'manual'));
    revalidatePath('/inbox');
    return { ok: true, text: r.created ? 'A plan is ready on the Approvals page.' : 'There is already a plan this week; it is on the Approvals page.' };
  } catch (e) { return { ok: false, text: message(e) }; }
}
