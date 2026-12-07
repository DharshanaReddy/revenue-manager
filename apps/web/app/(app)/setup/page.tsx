import type { Metadata } from 'next';
import Link from 'next/link';
import { desc } from 'drizzle-orm';
import { localDate } from '@stowly/core';
import { s } from '@stowly/db';
import { TEMPLATES } from '@stowly/connectors';
import { loadSettings, setupProblems } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { AddSite, MakePlan, NoticePeriod, SwitchOn, TemplateLink, Upload, WordingForm, type Wording } from './forms.tsx';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Getting started' };

const DEFAULT_SUBJECT = { increase: 'About your storage unit', correction: 'A correction about your storage rent' } as const;
const KIND_LABEL = { increase: 'Rent increase letter', correction: 'Correction letter (sent if an increase is undone)' } as const;

/** Everything a new business needs before leaving shadow mode, in one place. */
export default async function Setup() {
  const d = await asMember(async (c, m) => {
    const sites = await c.o.tx.select().from(s.site).orderBy(s.site.name);
    const templates = await c.o.tx.select().from(s.noticeTemplate).orderBy(desc(s.noticeTemplate.version));
    const units = (await c.o.tx.select({ id: s.unit.id }).from(s.unit)).length;
    const leases = (await c.o.tx.select({ id: s.lease.id }).from(s.lease)).length;
    return { role: m.role, sites, templates, units, leases, problems: await setupProblems(c), mode: (await loadSettings(c)).org.mode, enabled: (await loadSettings(c)).org.enabled, today: localDate(c.now, sites[0]?.timeZone ?? 'UTC') };
  });
  const isOwner = d.role === 'owner', canUpload = isOwner || d.role === 'manager';
  const jurisdictions = [...new Set(d.sites.map(x => x.jurisdiction))];
  const wording = (j: string, kind: 'increase' | 'correction'): Wording => {
    const t = d.templates.find(x => x.jurisdiction === j && x.kind === kind);
    return { jurisdiction: j, kind, subject: t?.subject ?? DEFAULT_SUBJECT[kind], greeting: t?.greeting ?? '', closing: t?.closing ?? '', requiredWording: t?.requiredWording ?? '', version: t?.version ?? null };
  };
  const steps: [string, boolean][] = [
    ['Add your sites', d.sites.length > 0],
    ['Upload units and leases', d.units > 0 && d.leases > 0],
    ['Switch on the Revenue Manager (plans only while in shadow mode)', d.enabled],
    ['Confirm each site’s notice period', d.sites.length > 0 && d.sites.every(x => x.noticeConfirmedAt)],
    ['Save increase and correction letter wording', d.sites.length > 0 && !d.problems.some(p => p.includes('wording'))],
  ];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Getting started</h1>
        <p className="mt-1 max-w-3xl text-stone-600">
          Until these are done you stay in shadow mode: I make plans you can look at, but nothing reaches tenants and no rents change.
          {d.mode !== 'shadow' && ' You have already left shadow mode; changes here still apply.'}
        </p>
      </div>

      <Card title="Checklist">
        <ol className="space-y-1 text-sm">
          {steps.map(([label, ok], i) => <li key={label} className="flex items-center gap-2"><span className="w-5 text-stone-500">{i + 1}.</span>{label} {ok ? <Badge tone="green">done</Badge> : <Badge tone="amber">to do</Badge>}</li>)}
        </ol>
        {d.problems.length === 0 && d.units > 0 && d.enabled
          ? <p className="mt-3 text-sm text-stone-700">Ready. You can leave shadow mode in <Link href="/settings" className="text-teal-700 underline">Settings</Link> when you choose.</p>
          : d.problems.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs text-stone-600">{d.problems.map(p => <li key={p}>{p}</li>)}</ul>}
        {isOwner && !d.enabled && <div className="mt-4 border-t border-stone-100 pt-4"><SwitchOn /></div>}
        {canUpload && d.enabled && d.leases > 0 && <div className="mt-4 border-t border-stone-100 pt-4"><MakePlan /></div>}
      </Card>

      <Card title="Sites">
        {d.sites.length > 0 && (
          <ul className="space-y-4">
            {d.sites.map(x => (
              <li key={x.id} className="border-b border-stone-100 pb-4 last:border-0">
                <p className="font-medium">{x.name} <span className="text-sm font-normal text-stone-500">· ID in your files: <code>{x.externalId}</code> · {x.jurisdiction} · {x.timeZone}</span></p>
                <p className="text-sm text-stone-600">
                  Notice period: {x.noticeConfirmedAt ? `${x.noticeDays} days, confirmed` : <Badge tone="amber">not confirmed</Badge>} · Data as of: {x.dataAsOf ? localDate(x.dataAsOf, x.timeZone) : 'no upload yet'}
                </p>
                {isOwner && <div className="mt-2"><NoticePeriod siteId={x.id} days={x.noticeDays ?? null} /></div>}
              </li>
            ))}
          </ul>
        )}
        {isOwner ? <div className={d.sites.length ? 'mt-4 border-t border-stone-100 pt-4' : ''}><h3 className="mb-2 text-sm font-medium">Add a site</h3><AddSite /></div>
          : <p className="text-sm text-stone-600">Only an owner can add sites or confirm notice periods.</p>}
      </Card>

      <Card title="Upload your rent roll">
        <p className="mb-3 text-sm text-stone-600">
          Export from your storage software as CSV. Columns are matched by name; the <code>site_id</code> must match a site ID above. Amounts like 95 or 95.00, dates as YYYY-MM-DD, flags as yes or no.
          If any row has a problem, nothing is saved and every problem is listed. A lease missing from a new leases file is marked &ldquo;missing&rdquo;, never assumed to have moved out.
        </p>
        <p className="mb-3 flex flex-wrap gap-4 text-sm">
          <TemplateLink name="units" columns={TEMPLATES.units} /><TemplateLink name="leases" columns={TEMPLATES.leases} /><TemplateLink name="rate_history" columns={TEMPLATES.rate_history} />
        </p>
        {canUpload ? (d.sites.length ? <Upload today={d.today} /> : <p className="text-sm text-stone-600">Add a site first.</p>) : <p className="text-sm text-stone-600">Only owners and managers can upload.</p>}
        <p className="mt-3 text-sm text-stone-500">Now: {d.units} units and {d.leases} leases.</p>
      </Card>

      <Card title="Tenant letter wording">
        <p className="mb-3 text-sm text-stone-600">One set per country or state. Rents, dates and your contact details are always added by me and can&apos;t be removed. Write only what your adviser has approved: Stowly doesn&apos;t provide legal wording.</p>
        {!jurisdictions.length && <p className="text-sm text-stone-600">Add a site first.</p>}
        {jurisdictions.map(j => (
          <div key={j} className="space-y-4">
            <h3 className="font-medium">{j}</h3>
            {(['increase', 'correction'] as const).map(k => {
              const w = wording(j, k);
              return (
                <div key={k} className="rounded-lg border border-stone-200 p-4">
                  <p className="mb-2 text-sm font-medium">{KIND_LABEL[k]} {w.version ? <Badge tone="green">version {w.version}</Badge> : <Badge tone="amber">not saved</Badge>}</p>
                  {isOwner ? <WordingForm w={w} /> : <p className="text-sm text-stone-600">Only an owner can change wording.</p>}
                </div>
              );
            })}
          </div>
        ))}
        <p className="mt-3 text-sm text-stone-500">Value points, the letter style test and previews are in <Link href="/settings" className="text-teal-700 underline">Settings → Tenant letters</Link>. Payment reminder wording is on the <Link href="/collections" className="text-teal-700 underline">Collections</Link> page.</p>
      </Card>

      <p className="text-sm text-stone-500">Run more than one business? <Link href="/welcome?another=1" className="text-teal-700 underline">Add another business</Link>. Each one is kept completely separate, and you switch between them at the top of the page.</p>
    </div>
  );
}
