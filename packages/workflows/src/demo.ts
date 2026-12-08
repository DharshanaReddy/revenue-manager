import { eq } from 'drizzle-orm';
import { mockData } from '@stowly/connectors';
import { localDate } from '@stowly/core';
import { s, withOrg, type RootDb } from '@stowly/db';
import { changeMode, confirmNoticePeriod, createOrganization, createSite, importData, saveTemplate, updateSettings } from './setup.ts';
import { startRun } from './runs.ts';
import type { Ctx } from './base.ts';

/** A fictional operator with 3 sites and about 600 units, owned by `ownerUserId`, with one plan waiting. */
export async function seedDemo(db: RootDb, ownerUserId: string, now: Date): Promise<{ orgId: string; runId: string }> {
  const orgId = await createOrganization(db, { name: 'Fernleigh Storage (demo)', currency: 'USD', locale: 'en-US', ownerUserId });
  await db.update(s.organization).set({ featureEnabled: true }).where(eq(s.organization.id, orgId));
  const data = mockData(localDate(now, 'America/Chicago'));
  const runId = await withOrg(db, orgId, async o => {
    const c: Ctx = { o, actor: { kind: 'user', userId: ownerUserId }, now };
    for (const x of data.sites) {
      const id = await createSite(c, { externalId: x.siteId, name: x.name, address: x.address, timeZone: x.timeZone, jurisdiction: 'DEMO', contact: 'office@example.test' });
      await confirmNoticePeriod(c, id, 30, true);
    }
    for (const kind of ['increase', 'correction'] as const) await saveTemplate(c, { jurisdiction: 'DEMO', kind, subject: 'About your storage unit', greeting: 'Hello,', closing: 'Thank you', requiredWording: '[demo only: operator-supplied wording goes here]' });
    await importData(c, { types: data.types, units: data.units, leases: data.leases, history: data.history, dataAsOf: now });
    await updateSettings(c, { enabled: true });
    await changeMode(c, 'approve_all');
    return (await startRun(c, 'manual', { seed: 'demo' })).runId;
  });
  return { orgId, runId };
}
