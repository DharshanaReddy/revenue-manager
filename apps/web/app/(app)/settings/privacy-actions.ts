'use server';
import { eraseTenant, findTenants, type TenantMatch } from '@stowly/workflows';
import { asMember, message } from '@/lib/session.ts';

export type Found = { tenants: TenantMatch[] } | { error: string } | null;

export async function findTenantsAction(_: Found, f: FormData): Promise<Found> {
  try { return { tenants: await asMember(c => findTenants(c, String(f.get('q') ?? '').slice(0, 100))) }; } catch (e) { return { error: message(e) }; }
}
export async function eraseTenantAction(_: { ok: boolean; text: string } | null, f: FormData): Promise<{ ok: boolean; text: string }> {
  if (f.get('typed') !== 'ERASE') return { ok: false, text: 'Type ERASE to confirm.' };
  try {
    const r = await asMember(c => eraseTenant(c, String(f.get('id') ?? '')));
    return { ok: true, text: `Erased.${r.chatMessagesScrubbed ? ` Also removed their details from ${r.chatMessagesScrubbed} chat message${r.chatMessagesScrubbed === 1 ? '' : 's'}.` : ''}` };
  } catch (e) { return { ok: false, text: message(e) }; }
}
