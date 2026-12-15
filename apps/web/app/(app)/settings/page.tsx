import { Fragment } from 'react';
import { and, desc, eq } from 'drizzle-orm';
import { exponentOf, localDate } from '@stowly/core';
import { chat, ev, s } from '@stowly/db';
import { getOrg, loadSettings, offerResults, siteSeasons, valuePoints } from '@stowly/workflows';
import { Offers, type OffersView } from './offers.tsx';
import { Notices, type NoticeView } from './notices.tsx';
import { Season, type SeasonView } from './season.tsx';
import { Badge, Card } from '@/components/ui.tsx';
import { app } from '@/lib/server.ts';
import { asMember } from '@/lib/session.ts';
import { preferenceFor } from '@stowly/messaging';
import { LimitsForm, LinkForm, ModeForm, PauseForm, PrefForm } from './forms.tsx';
import { TenantData } from './tenant-data.tsx';
import { Connections, type EndpointView } from './connections.tsx';
import { SUBSCRIBABLE } from '@stowly/events';

export const dynamic = 'force-dynamic';
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export default async function SettingsPage() {
  const { db } = await app();
  const d = await asMember(async (c, m) => {
    const org = await getOrg(c);
    const st = (await loadSettings(c)).org;
    const sites = await c.o.tx.select().from(s.site);
    const pref = await preferenceFor(db, c.o, m.userId);
    const ends = await c.o.tx.select().from(ev.webhookEndpoint);
    const dels = await c.o.tx.select({ d: ev.webhookDelivery, type: ev.outboxEvent.type }).from(ev.webhookDelivery).innerJoin(ev.outboxEvent, eq(ev.outboxEvent.id, ev.webhookDelivery.eventId));
    const endpoints: EndpointView[] = ends.map(e => {
      const mine = dels.filter(x => x.d.endpointId === e.id);
      return { id: e.id, name: e.name, url: e.url, eventTypes: e.eventTypes, delivered: mine.filter(x => x.d.status === 'delivered').length, pending: mine.filter(x => x.d.status === 'pending' || x.d.status === 'sending').length,
        dead: mine.filter(x => x.d.status === 'dead').slice(0, 10).map(x => ({ id: x.d.id, type: x.type, error: x.d.lastError })) };
    });
    const hasInbound = (await c.o.tx.select().from(ev.inboundSecret)).length > 0;
    const seasons: Record<string, SeasonView> = {};
    for (const x of (await siteSeasons(c)).values()) seasons[x.siteId] = { siteId: x.siteId, neutral: x.profile.neutral, neutralReason: x.profile.neutralReason, months: x.profile.months, minMonths: x.minMonths, factors: x.profile.factors, high: [...x.high].sort((a, b) => a - b), blackout: x.blackout };
    const juris = sites[0]?.jurisdiction;
    const [tpl] = juris ? await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, juris), eq(s.noticeTemplate.kind, 'increase'))).orderBy(desc(s.noticeTemplate.version)).limit(1) : [];
    const notices: NoticeView = { points: await valuePoints(c), mode: st.notice_style_mode, marketLine: st.market_line,
      template: juris ? { jurisdiction: juris, subject: tpl?.subject ?? 'About your storage unit', greeting: tpl?.greeting ?? '', closing: tpl?.closing ?? '', requiredWording: tpl?.requiredWording ?? '' } : null };
    const or = await offerResults(c);
    const offers: OffersView = { enabled: st.offers_enabled, months: st.offer_prepay_months, keep: st.offer_prepay_keep_pct, move: st.offer_move_enabled,
      counts: { offered: or.groups.offered, notOffered: or.groups.notOffered, accepted: or.counts.accepted, confirmed: or.counts.confirmed }, result: or.analysis };
    return { org, st, sites, pref, m, endpoints, hasInbound, seasons, notices, offers };
  });
  const links = await db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.userId, d.m.userId), eq(chat.channelIdentity.memberOrgId, d.m.orgId)));
  const isOwner = d.m.role === 'owner', canManage = isOwner || d.m.role === 'manager';
  const exp = exponentOf(d.org.currency);
  const money = (n: number | null) => (n === null ? '' : (n / 10 ** exp).toFixed(exp));
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Setup</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Settings</h1>
      </header>
      <Card title="How I work">
        <ModeForm mode={d.st.mode} isOwner={isOwner} />
        <div className="mt-4 border-t border-stone-100 pt-4"><PauseForm paused={d.org.paused} canManage={canManage} /></div>
      </Card>
      <Card title="Limits">
        {!isOwner && <p className="mb-3 text-sm text-stone-600">Only an owner can change these.</p>}
        <LimitsForm st={d.st} money={{ min: money(d.st.min_increase_amount), max: money(d.st.max_increase_amount) }} isOwner={isOwner} />
      </Card>
      <Card title="How I contact you">
        <PrefForm channel={d.pref.channel ?? (links.some(l => l.channel === 'whatsapp' && l.verifiedAt) ? 'whatsapp' : 'email')} timeZone={d.pref.timeZone} quietStart={hhmm(d.pref.quietStart)} quietEnd={hhmm(d.pref.quietEnd)} />
        <div className="mt-4 border-t border-stone-100 pt-4">
          <h3 className="text-sm font-medium">Linked for messaging</h3>
          <ul className="mt-2 space-y-1 text-sm">
            <li>Email: {d.m.email} <Badge tone="green">account email</Badge></li>
            {links.map(l => <li key={l.id}>{l.channel === 'whatsapp' ? 'WhatsApp' : l.channel === 'sms' ? 'Text messages' : 'Email'}: {l.address} {l.verifiedAt ? <Badge tone="green">linked</Badge> : <Badge tone="amber">waiting for code</Badge>}</li>)}
          </ul>
          {canManage && <LinkForm />}
        </div>
      </Card>
      {isOwner && <Card title="Tenant letters"><Notices v={d.notices} /></Card>}
      {isOwner && <Card title="Retention offers"><Offers v={d.offers} /></Card>}
      {isOwner && <Card title="Connections"><Connections endpoints={d.endpoints} types={SUBSCRIBABLE} hasInbound={d.hasInbound} inboundUrl={`${(await app()).baseUrl}/api/events/in/${d.m.orgId}`} /></Card>}
      {isOwner && <Card title="Tenant data requests"><TenantData /></Card>}
      <Card title="Sites">
        <div id="sites" className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Site</th><th>Notice period</th><th>Data as of</th></tr></thead>
          <tbody>{d.sites.map(x => {
            const stale = !x.dataAsOf || Date.now() - x.dataAsOf.getTime() > d.st.stale_after_days * 86_400_000;
            return (
              <Fragment key={x.id}>
                <tr className="border-t border-stone-100">
                  <td className="py-1.5 font-medium">{x.name}</td>
                  <td>{x.noticeConfirmedAt ? `${x.noticeDays} days${x.requiresMail ? ', by post' : ''}` : <Badge tone="amber">not confirmed</Badge>}</td>
                  <td>{x.dataAsOf ? localDate(x.dataAsOf, x.timeZone) : 'never'} {stale && <Badge tone="red">out of date</Badge>}</td>
                </tr>
                {d.seasons[x.id] && <tr><td colSpan={3} className="pb-3"><Season v={d.seasons[x.id]!} isOwner={isOwner} /></td></tr>}
              </Fragment>
            );
          })}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
