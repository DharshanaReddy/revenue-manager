import { eq } from 'drizzle-orm';
import { formatMoney } from '@stowly/core';
import { migratePg, openPg, openTestDb, s, withOrg } from '@stowly/db';
import { seedDemo } from './demo.ts';

/** Prints the fictional demo's first plan. Uses DATABASE_URL when set, otherwise a throwaway in-memory database. */
const url = process.env.DATABASE_URL;
if (url) await migratePg(url);
const { db, close } = url ? openPg(url) : await openTestDb();
const email = 'demo-owner@example.test', now = new Date();
if ((await db.select().from(s.appUser).where(eq(s.appUser.email, email))).length) { console.log('Demo already loaded.'); await close(); process.exit(0); }
const [user] = await db.insert(s.appUser).values({ email, name: 'Demo owner' }).returning();
const { orgId, runId } = await seedDemo(db, user!.id, now);
await withOrg(db, orgId, async o => {
  const [r] = await o.tx.select().from(s.run).where(eq(s.run.id, runId));
  const f = (n: number) => formatMoney(n, 'GBP', 'en-GB'), fc = r!.forecast;
  console.log(r!.counts);
  console.log(`${fc.count} increases, +${f(fc.grossMonthly)}/month before move-outs; estimate ${f(fc.extraMonthly.p10)}-${f(fc.extraMonthly.p90)}, ~${fc.moveOuts.expected.toFixed(1)} move-outs, 12-month net ${f(fc.net12m.expected)} (default assumptions)`);
  for (const x of (await o.tx.select().from(s.recommendation)).slice(0, 3)) console.log(' -', x.explanation);
});
await close();
