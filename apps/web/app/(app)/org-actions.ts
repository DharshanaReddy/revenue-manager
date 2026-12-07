'use server';
import { redirect } from 'next/navigation';
import { chooseOrg, viewer } from '@/lib/session.ts';

/** Opens another of the person's own businesses. A business they don't belong to is refused. */
export async function switchOrgAction(f: FormData): Promise<void> {
  const v = await viewer();
  if (!v?.twoFactor) redirect('/sign-in');
  const orgId = String(f.get('orgId') ?? '');
  if (!v.memberships.some(m => m.orgId === orgId)) redirect('/no-access');
  await chooseOrg(orgId);
  redirect('/chat');
}
