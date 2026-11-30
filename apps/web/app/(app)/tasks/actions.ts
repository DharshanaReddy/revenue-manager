'use server';
import { revalidatePath } from 'next/cache';
import { confirmManualApply } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export async function markAppliedAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  try {
    await asMember(c => confirmManualApply(c, String(f.get('id'))));
    revalidatePath('/tasks');
    return { ok: true, text: 'Marked as done.' };
  } catch (e) { return { ok: false, text: message(e) }; }
}
