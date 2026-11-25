import { mockData } from '@stowly/connectors';
import { formatMoney, localDate } from '@stowly/core';
import { migratePg, openPg, openTestDb, s, withOrg } from '@stowly/db';
import { changeMode, confirmNoticePeriod, createOrganization, createSite, importData, saveTemplate, startRun, updateSettings, type Ctx } from './index.ts';
import { eq } from 'drizzle-orm';

/** Fictional demo. Uses DATABASE_URL when set, otherwise a throwaway in-memory database. */
const url = process.env.DATABASE_URL;
if (url) await migratePg(url);
const { db, close } = url ? openPg(url) : await openTestDb();
const email = 'demo-owner@example.test', now = new Date();
if ((await db.select().from(s.appUser).where(eq(s.appUser.email, email))).length) { console.log('Demo already loaded.'); await close(); process.exit(0); }
const [user] = await db.insert(s.appUser).values({ email, name: 'Demo owner' }).returning();
const org = await createOrganization(db, { name: 'Fernleigh Storage (demo)', currency: 'GBP', locale: 'en-GB', ownerUserId: user!.id });
await db.update(s.organization).set({ featureEnabled: true }).where(eq(s.organization.id, org));
const data = mockData(localDate(now, 'Europe/London'));
await withOrg(db, org, async o => {
  const c: Ctx = { o, actor: { kind: 'user', userId: user!.id }, now };
  for (const x of data.sites) {
    const id = await createSite(c, { externalId: x.siteId, name: x.name, address: x.address, timeZone: x.timeZone, jurisdiction: 'DEMO', contact: 'office@example.test' });
    await confirmNoticePeriod(c, id, 30, true);
  }
  for (const kind of ['increase', 'correction'] as const) await saveTemplate(c, { jurisdiction: 'DEMO', kind, subject: 'About your storage unit', greeting: 'Hello,', closing: 'Thank you', requiredWording: '[demo only: operator-supplied wording goes here]' });
  await importData(c, { types: data.types, units: data.units, leases: data.leases, history: data.history, dataAsOf: now });
  await updateSettings(c, { enabled: true });
  await changeMode(c, 'approve_all');
  const { runId } = await startRun(c, 'manual', { seed: 'demo' });
  const [r] = await o.tx.select().from(s.run).where(eq(s.run.id, runId));
  const f = (n: number) => formatMoney(n, 'GBP', 'en-GB'), fc = r!.forecast;
  console.log(r!.counts);
  console.log(`${fc.count} increases, +${f(fc.grossMonthly)}/month before move-outs; estimate ${f(fc.extraMonthly.p10)}-${f(fc.extraMonthly.p90)}, ~${fc.moveOuts.expected.toFixed(1)} move-outs, 12-month net ${f(fc.net12m.expected)} (default assumptions)`);
  for (const x of (await o.tx.select().from(s.recommendation)).slice(0, 3)) console.log(' -', x.explanation);
});
await close();
