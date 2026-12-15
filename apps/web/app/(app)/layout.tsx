import { PRODUCT } from '@stowly/config';
import { withOrg } from '@stowly/db';
import { getOrg, loadSettings } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { asMember, viewer } from '@/lib/session.ts';
import { Sidebar } from './sidebar.tsx';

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
    <div className="flex min-h-dvh flex-col md:flex-row">
      <Sidebar product={PRODUCT.name} business={org.name} aiName={org.aiName} mode={mode} paused={paused} orgId={org.id} others={others} />
      <div className="flex min-w-0 flex-1 flex-col">
        {mode === 'shadow' && <Notice>Shadow mode – nothing is sent to tenants and no rents change</Notice>}
        {paused && <Notice tone="red">Paused – no plans, notices or rent changes until you resume</Notice>}
        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 md:px-10">{children}</main>
      </div>
    </div>
  );
}

/** A hazard-taped strip across the top of the page. */
function Notice({ children, tone = 'amber' }: { children: React.ReactNode; tone?: 'amber' | 'red' }) {
  return (
    <div className={`flex items-stretch border-b ${tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
      <span aria-hidden className="hazard w-2.5 shrink-0" />
      <p className="px-4 py-2 text-[13px] font-medium">{children}</p>
    </div>
  );
}
