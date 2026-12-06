'use server';
import { headers } from 'next/headers';
import { acceptOffer } from '@stowly/workflows';
import { clientIp, limits } from '@/lib/limits.ts';
import { withOffer } from './load.ts';

export type OfferState = { ok: boolean; text: string } | null;

/** The tenant's choice. Nothing changes yet: the business arranges it and confirms in writing. */
export async function chooseOfferAction(_: OfferState, f: FormData): Promise<OfferState> {
  if (!limits().link.take(clientIp(await headers()))) return { ok: false, text: 'Too many tries. Wait a minute and try again.' };
  const kind = f.get('kind');
  if (kind !== 'prepay' && kind !== 'move') return { ok: false, text: 'Choose one of the options.' };
  const res = await withOffer(String(f.get('token') ?? ''), (c, id) => acceptOffer(c, id, kind));
  if (res === 'accepted') return { ok: true, text: "Thank you. We've received your choice and will be in touch to arrange it. Nothing changes until we confirm it to you in writing." };
  if (res === 'already') return { ok: true, text: "We've already received your choice. We'll be in touch." };
  return { ok: false, text: 'This offer has closed. The new rent in our letter stands; contact us if you have questions.' };
}
