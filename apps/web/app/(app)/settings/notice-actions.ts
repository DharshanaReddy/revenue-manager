'use server';
import { revalidatePath } from 'next/cache';
import { noLlm, suggestValueWording, type Suggestion } from '@stowly/assistant';
import { approveValuePoints, previewNotice, saveTemplate, saveValuePoints, setNoticeStyleMode, updateSettings } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { asMember, message } from '@/lib/session.ts';

export type Res = { ok: boolean; text: string } | null;
const points = (f: FormData) => f.getAll('point').map(String).map(s => s.trim()).filter(Boolean);

export async function savePointsAction(_: Res, f: FormData): Promise<Res> {
  try { await asMember(c => saveValuePoints(c, points(f))); revalidatePath('/settings'); return { ok: true, text: 'Saved. Approve them to use them in letters.' }; } catch (e) { return { ok: false, text: message(e) }; }
}
export async function approvePointsAction(): Promise<Res> {
  try { const n = await asMember(c => approveValuePoints(c)); revalidatePath('/settings'); return { ok: true, text: `Approved ${n} points.` }; } catch (e) { return { ok: false, text: message(e) }; }
}
/** Suggestions only reuse the owner's own words; anything else comes back unchanged. */
export async function suggestAction(facts: string[]): Promise<Suggestion[] | { error: string }> {
  try {
    await asMember(async () => undefined);
    const a = await app();
    return await suggestValueWording(process.env.ANTHROPIC_API_KEY ? a.llm : noLlm, facts.map(f => f.trim()).filter(Boolean).slice(0, 4));
  } catch (e) { return { error: message(e) }; }
}
export async function styleAction(_: Res, f: FormData): Promise<Res> {
  try {
    const mode = String(f.get('mode')) as 'experiment' | 'plain' | 'value';
    await asMember(async c => { await setNoticeStyleMode(c, mode); await updateSettings(c, { market_line: f.get('market_line') === 'on' }); });
    revalidatePath('/settings');
    return { ok: true, text: 'Saved.' };
  } catch (e) { return { ok: false, text: message(e) }; }
}
const draftOf = (f: FormData) => ({ greeting: String(f.get('greeting') ?? ''), closing: String(f.get('closing') ?? ''), requiredWording: String(f.get('requiredWording') ?? '') });
export async function previewAction(f: FormData): Promise<{ plain: string; value: string; unit: string } | null | { error: string }> {
  try { return await asMember(c => previewNotice(c, draftOf(f))); } catch (e) { return { error: message(e) }; }
}
export async function saveTemplateAction(_: Res, f: FormData): Promise<Res> {
  try {
    const v = await asMember(c => saveTemplate(c, { jurisdiction: String(f.get('jurisdiction')), kind: 'increase', subject: String(f.get('subject') ?? ''), ...draftOf(f) }));
    revalidatePath('/settings');
    return { ok: true, text: `Saved as version ${v}. New letters use it.` };
  } catch (e) { return { ok: false, text: message(e) }; }
}
