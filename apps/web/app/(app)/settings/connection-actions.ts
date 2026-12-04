'use server';
import { revalidatePath } from 'next/cache';
import { addEndpoint, removeEndpoint, retryDelivery, rotateInboundSecret, sendTestEvent } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Shown = { ok: boolean; text: string; secret?: string } | null;
const master = () => { const k = process.env.AUTH_SECRET; if (!k) throw new Error('AUTH_SECRET is not set'); return k; };
const done = (text: string, secret?: string): Shown => { revalidatePath('/settings'); return { ok: true, text, secret }; };

export async function addEndpointAction(_: Shown, f: FormData): Promise<Shown> {
  try {
    const r = await asMember(c => addEndpoint(c, master(), { name: String(f.get('name') ?? ''), url: String(f.get('url') ?? ''), eventTypes: f.getAll('type').map(String) }));
    return done('Connected. Copy the signing secret now: it is shown only once.', r.secret);
  } catch (e) { return { ok: false, text: message(e) }; }
}
export async function endpointAction(_: Shown, f: FormData): Promise<Shown> {
  const id = String(f.get('id') ?? ''), what = f.get('do');
  try {
    if (what === 'test') { await asMember(c => sendTestEvent(c, id)); return done('Test event queued. It goes out within a minute or two.'); }
    if (what === 'remove') { await asMember(c => removeEndpoint(c, id)); return done('Removed.'); }
    if (what === 'retry') { await asMember(c => retryDelivery(c, id)); return done('Queued again.'); }
    return { ok: false, text: 'Unknown action' };
  } catch (e) { return { ok: false, text: message(e) }; }
}
export async function rotateInboundAction(): Promise<Shown> {
  try { return done('New incoming secret. Copy it now: it is shown only once, and the old one has stopped working.', await asMember(c => rotateInboundSecret(c, master()))); }
  catch (e) { return { ok: false, text: message(e) }; }
}
