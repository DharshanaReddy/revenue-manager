'use server';
import { revalidatePath } from 'next/cache';
import { confirmManualApply, confirmStreetApplied, keepAfterSignal, revert, confirmOffer } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { asMember, message, requireMember } from '@/lib/session.ts';

export async function markAppliedAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  try {
    await asMember(c => confirmManualApply(c, String(f.get('id'))));
    revalidatePath('/tasks');
    return { ok: true, text: 'Marked as done.' };
  } catch (e) { return { ok: false, text: message(e) }; }
}

export async function keepAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  try { await asMember(c => keepAfterSignal(c, String(f.get('id')))); revalidatePath('/tasks'); return { ok: true, text: 'Kept.' }; } catch (e) { return { ok: false, text: message(e) }; }
}
/** Same revert as "undo 214" in chat: cancels with a correction letter, or restores the old rent. */
export async function undoAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  try {
    const m = await requireMember();
    const a = await app();
    const r = await revert(a.db, m.orgId, { kind: 'user', userId: m.userId }, String(f.get('id')), a.deps().connector, new Date(), { sendCorrection: true });
    revalidatePath('/tasks');
    return { ok: true, text: r === 'manual_restore' ? 'Undone: change the rent back in your system (see the new task).' : 'Undone.' };
  } catch (e) { return { ok: false, text: message(e) }; }
}

export async function streetDoneAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  try { await asMember(c => confirmStreetApplied(c, String(f.get('id')))); revalidatePath('/tasks'); return { ok: true, text: 'Recorded.' }; } catch (e) { return { ok: false, text: message(e) }; }
}

/** Owner only (checked by the workflow): the tenant's chosen offer was arranged, or it didn't happen. */
export async function offerDecisionAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  const happened = f.get('happened') === 'yes';
  try { await asMember(c => confirmOffer(c, String(f.get('id')), happened)); revalidatePath('/tasks'); return { ok: true, text: happened ? 'Confirmed. The tenant will get a letter.' : 'Recorded. The tenant will get a letter saying the original rent stands.' }; } catch (e) { return { ok: false, text: message(e) }; }
}
