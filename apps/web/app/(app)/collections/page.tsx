import type { Metadata } from 'next';
import { desc, eq } from 'drizzle-orm';
import { formatMoney } from '@stowly/core';
import { s } from '@stowly/db';
import { CANCEL_TEXT, getOrg, HOLD_TEXT, listReminders, loadSettings, missingWording, whoIsBehind } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { Decide, Settings, Wording, type WordingView } from './forms.tsx';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Collections' };
const STATUS: Record<string, [string, 'teal' | 'green' | 'stone' | 'red' | 'amber']> = {
  pending_approval: ['Waiting for you', 'teal'], draft: ['Shadow only', 'stone'], approved: ['Approved, not sent yet', 'teal'], sent: ['Sent', 'green'],
  rejected: ['Skipped', 'stone'], expired: ['Expired', 'stone'], cancelled: ['Not sent', 'amber'], failed: ['Failed', 'red'],
};
/** Suggested starting words. Nothing is used until the owner saves it. */
const DRAFT = { subject: 'A reminder about your storage payment', greeting: 'Hello,', requiredWording: '', closing: 'Thank you,\nThe team' };

/** Collections (D47-D49): who is behind, reminders waiting for approval, and the owner's settings and wording. */
export default async function Collections() {
  const d = await asMember(async (c, m) => {
    const sites = await c.o.tx.select().from(s.site);
    const templates = await c.o.tx.select().from(s.noticeTemplate).where(eq(s.noticeTemplate.kind, 'reminder')).orderBy(desc(s.noticeTemplate.version));
    return {
      org: await getOrg(c), role: m.role, st: (await loadSettings(c)).org, missing: await missingWording(c), behind: await whoIsBehind(c),
      waiting: (await listReminders(c, ['pending_approval'])).sort((a, b) => a.r.pastDueSince.localeCompare(b.r.pastDueSince) || a.unit.localeCompare(b.unit, 'en', { numeric: true })), all: await listReminders(c), recent: (await listReminders(c)).filter(x => x.r.status !== 'pending_approval').slice(0, 30),
      regions: [...new Set(sites.map(x => x.jurisdiction))].sort().map(j => { const t = templates.find(x => x.jurisdiction === j); return { j, t, site: sites.find(x => x.jurisdiction === j)! }; }),
    };
  });
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  const isOwner = d.role === 'owner', canDecide = d.role !== 'viewer';
  const total = d.behind.reduce((a, b) => a + b.lease.balanceDue, 0);
  // The latest reminder for each lease's current episode, to say "waiting for you" or "sent" instead of a generic reason.
  const latest = (leaseId: string, since: string) => d.all.find(x => x.r.leaseId === leaseId && x.r.pastDueSince === since);
  const reminderText = (b: (typeof d.behind)[number]) => {
    if (!d.st.collections_enabled) return '—';
    const r = latest(b.lease.id, b.lease.pastDueSince);
    if (b.hold === 'DONE_FOR_NOW' && r) return `day ${r.r.dayMark}: ${(STATUS[r.r.status]?.[0] ?? r.r.status).toLowerCase()}`;
    return b.hold ? HOLD_TEXT[b.hold] : `day ${b.mark} reminder due`;
  };
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Work</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Collections</h1>
        <p className="mt-1 max-w-3xl text-stone-600">
          Polite payment reminders by email for tenants who are behind, using the balances in your own system. Every reminder waits for your approval and is checked again just before it goes; anyone who has paid is skipped.
          It never adds fees, locks a unit, or mentions lien or auction steps. You are responsible for following the rules where your sites are.
        </p>
      </header>

      {d.st.collections_enabled && (
        <Card title={d.waiting.length ? `${d.waiting.length} reminder${d.waiting.length === 1 ? '' : 's'} waiting for you` : 'Nothing waiting'} actions={canDecide && d.waiting.length > 1 ? <div className="flex gap-2"><Decide ids={d.waiting.map(x => x.r.id)} send label={`Send all ${d.waiting.length}`} /><Decide ids={d.waiting.map(x => x.r.id)} send={false} label="Skip all" /></div> : undefined}>
          {d.waiting.length === 0 ? <p className="text-stone-600">No reminders are due today.</p> : (
            <ul className="divide-y divide-stone-100">{d.waiting.map(({ r, unit, site }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>Unit {unit} at {site}: <span className="tabular-nums">{money(r.balanceDue)}</span> owed since {r.pastDueSince} <span className="text-stone-500">(day {r.dayMark} reminder)</span></span>
                {canDecide && <span className="flex gap-2"><Decide ids={[r.id]} send label="Send" /><Decide ids={[r.id]} send={false} label="Skip" /></span>}
              </li>
            ))}</ul>
          )}
          <p className="mt-2 text-xs text-stone-500">Reminders not decided within 3 days expire, so you always decide on recent figures.</p>
        </Card>
      )}

      <Card title={d.behind.length ? `${d.behind.length} behind on payments, ${money(total)} in all` : 'Nobody is behind'}>
        {d.behind.length === 0 ? <p className="text-stone-600">Your latest data shows no balances owed. Balances come from your system: in a spreadsheet, the <code className="text-xs">balance_due</code> and <code className="text-xs">past_due_since</code> columns.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
            <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Unit</th><th>Site</th><th className="text-right">Owed</th><th className="text-right">Days late</th><th>Reminder</th></tr></thead>
            <tbody>{d.behind.map(b => (
              <tr key={b.lease.id} className="border-t border-stone-100">
                <td className="py-1.5 font-medium">{b.unit}</td><td className="text-stone-600">{b.site.name}</td>
                <td className="text-right tabular-nums">{money(b.lease.balanceDue)}</td><td className="text-right tabular-nums">{b.daysLate}</td>
                <td className="text-stone-600">{reminderText(b)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      {isOwner && (
        <Card title="Settings">
          <Settings enabled={d.st.collections_enabled} days={d.st.collections_days} canSwitchOn={d.missing.length === 0} />
        </Card>
      )}
      {isOwner && d.regions.map(({ j, t, site }) => {
        const w: WordingView = t ? { jurisdiction: j, subject: t.subject, greeting: t.greeting, requiredWording: t.requiredWording, closing: t.closing, saved: true } : { jurisdiction: j, ...DRAFT, saved: false };
        return (
          <Card key={j} title={`Reminder wording (${j})`} actions={t ? <Badge tone="green">saved, version {t.version}</Badge> : <Badge tone="amber">not saved yet</Badge>}>
            {!t && <p className="mb-3 text-sm text-stone-600">A starting point is filled in. Change anything you like; nothing is used until you save it.</p>}
            <Wording w={w} example={{ amount: money(9500), since: '1 June 2026', unit: `Unit 101, ${site.name}`, contact: `${site.name}: ${site.contact}` }} />
          </Card>
        );
      })}

      {d.recent.length > 0 && (
        <Card title="Recent reminders">
          <ul className="divide-y divide-stone-100 text-sm">{d.recent.map(({ r, unit, site }) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>Unit {unit} at {site}: {money(r.balanceDue)}, day {r.dayMark}{r.status === 'cancelled' && r.statusReason ? <span className="text-stone-500"> ({CANCEL_TEXT[r.statusReason] ?? r.statusReason})</span> : null}</span>
              <Badge tone={STATUS[r.status]?.[1] ?? 'stone'}>{STATUS[r.status]?.[0] ?? r.status}</Badge>
            </li>
          ))}</ul>
        </Card>
      )}
    </div>
  );
}
