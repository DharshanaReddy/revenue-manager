'use server';
import { revalidatePath } from 'next/cache';
import { decideReminders, planReminders, saveTemplate, setCollectionsSettings } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Res = { ok: boolean; text: string; values?: Record<string, string> } | null;
const done = (text: string): Res => { revalidatePath('/collections'); return { ok: true, text }; };

/** "3, 10" -> [3, 10]. Anything that isn't a whole number makes the list invalid rather than being dropped. */
function days(raw: string): number[] | null | 'bad' {
  const t = raw.trim();
  if (!t) return null;
  const parts = t.split(/[\s,]+/).filter(Boolean);
  return parts.every(p => /^\d{1,3}$/.test(p)) ? parts.map(Number) : 'bad';
}
export async function settingsAction(_: Res, f: FormData): Promise<Res> {
  const values = { days: String(f.get('days') ?? ''), enabled: f.get('enabled') === 'on' ? 'on' : '' };
  const d = days(values.days);
  if (d === 'bad') return { ok: false, text: 'Enter whole numbers of days, like 3, 10.', values };
  try {
    await asMember(async c => { await setCollectionsSettings(c, { enabled: values.enabled === 'on', days: d }); if (values.enabled) await planReminders(c); });
    return done(values.enabled ? 'Switched on. Reminders due today are waiting for you below.' : 'Saved. Collections is off.');
  } catch (e) { return { ok: false, text: message(e), values }; }
}
export async function wordingAction(_: Res, f: FormData): Promise<Res> {
  const values = Object.fromEntries(['jurisdiction', 'subject', 'greeting', 'requiredWording', 'closing'].map(k => [k, String(f.get(k) ?? '')]));
  try {
    const v = await asMember(c => saveTemplate(c, { jurisdiction: values.jurisdiction!, kind: 'reminder', subject: values.subject!, greeting: values.greeting!, closing: values.closing!, requiredWording: values.requiredWording! }));
    return done(`Saved as version ${v}. Reminders use it from now on.`);
  } catch (e) { return { ok: false, text: message(e), values }; }
}
export async function decideAction(_: Res, f: FormData): Promise<Res> {
  try {
    const approve = f.get('do') === 'send';
    const n = await asMember(c => decideReminders(c, f.getAll('id').map(String), approve));
    return done(approve ? `${n} approved. They go out in the next few minutes, after a last check that the balance is still owed.` : `${n} skipped.`);
  } catch (e) { return { ok: false, text: message(e) }; }
}
