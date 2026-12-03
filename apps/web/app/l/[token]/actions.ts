'use server';
import { actOnLink, type Part } from '@stowly/conversation';
import { headers } from 'next/headers';
import { app } from '@/lib/server.ts';
import { clientIp, limits } from '@/lib/limits.ts';

export type LinkState = { parts: Part[]; links: Record<string, string> } | { error: string } | null;

/** Uses the link once, as its user. The reply may offer fresh single-use YES and NO links. */
export async function followLinkAction(_: LinkState, f: FormData): Promise<LinkState> {
  if (!limits().link.take(clientIp(await headers()))) return { error: 'Too many tries. Wait a minute and try again.' };
  const token = String(f.get('token') ?? '');
  const r = await actOnLink((await app()).deps(), token);
  if (!r) return { error: 'This link has expired or was already used.' };
  return { parts: r.outcome.parts, links: r.links };
}
