import Link from 'next/link';
import { PRODUCT } from '@stowly/config';
import { withOrg } from '@stowly/db';
import { getOrg, loadSettings } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { asMember, viewer } from '@/lib/session.ts';
import { switchOrgAction } from './org-actions.ts';

const NAV = [['/chat', 'Chat'], ['/setup', 'Getting started'], ['/inbox', 'Approvals'], ['/street-rates', 'New-customer prices'], ['/competitors', 'Competitors'], ['/unit-mix', 'Unit mix'], ['/collections', 'Collections'], ['/report', 'Report'], ['/history', 'History'], ['/tasks', 'Tasks'], ['/results', 'Results'], ['/settings', 'Settings']] as const;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { org, mode, paused } = await asMember(async c => {
    const org = await getOrg(c);
    return { org, mode: (await loadSettings(c)).org.mode, paused: org.paused };
  });
  // Every business this person belongs to, each read inside its own organization.
  const { db } = await app();
  const mine = (await viewer())?.memberships ?? [];
  const others = mine.length > 1 ? await Promise.all(mine.map(async m => ({ id: m.orgId, name: await withOrg(db, m.orgId, async o => (await getOrg({ o, actor: { kind: 'system' }, now: new Date() })).name) }))) : [];
  return (
    <div className="flex min-h-dvh flex-col">
      <nav className="sticky top-0 z-10 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-4 py-2 text-sm">
          <span className="mr-3 font-semibold whitespace-nowrap">{PRODUCT.name}{others.length ? null : <span className="font-normal text-stone-500"> · {org.name}</span>}</span>
          {others.length > 0 && (
            <form action={switchOrgAction} className="mr-2 flex items-center gap-1">
              <label className="sr-only" htmlFor="org-switch">Business</label>
              <select id="org-switch" name="orgId" defaultValue={org.id} className="max-w-48 rounded-md border border-stone-300 bg-white px-2 py-1 text-sm">
                {others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <button className="rounded-md border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50">Open</button>
            </form>
          )}
          {NAV.map(([href, label]) => <Link key={href} href={href} className="rounded-md px-2.5 py-1.5 whitespace-nowrap text-stone-700 hover:bg-stone-100">{label}</Link>)}
        </div>
        {mode === 'shadow' && <p className="bg-amber-50 py-1 text-center text-xs font-medium text-amber-900">Shadow mode – nothing is sent to tenants and no rents change</p>}
        {paused && <p className="bg-red-50 py-1 text-center text-xs font-medium text-red-900">Paused – no plans, notices or rent changes until you resume</p>}
      </nav>
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</div>
    </div>
  );
}
