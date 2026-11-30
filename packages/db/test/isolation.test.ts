import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { audit, chat, listOrgIds, openTestDb, s, withOrg, type RootDb } from '../src/index.ts';

let db: RootDb, close: () => Promise<void>;
const site = (orgId: string, id: string) => ({ id, orgId, externalId: id, name: id, address: 'x', timeZone: 'UTC', jurisdiction: 'XX', contact: 'c' });
beforeAll(async () => {
  ({ db, close } = await openTestDb());
  await db.insert(s.organization).values(['a', 'b'].map(id => ({ id, name: id, currency: 'GBP' as const, locale: 'en-GB', aiName: 'Robin' })));
  for (const o of ['a', 'b']) await withOrg(db, o, x => x.tx.insert(s.site).values(site(o, 'site-' + o)).then(() => undefined));
});
afterAll(() => close());
/** The driver message is wrapped by Drizzle, so look at the cause. */
const failsWith = async (p: Promise<unknown>, re: RegExp) => {
  const e = await p.then(() => null, (x: Error & { cause?: Error }) => x);
  expect(e).not.toBeNull();
  expect(`${e!.message} ${e!.cause?.message ?? ''}`).toMatch(re);
};

describe('organization isolation', () => {
  it('unfiltered reads only return own rows', async () => {
    expect((await withOrg(db, 'a', o => o.tx.select().from(s.site))).map(x => x.id)).toEqual(['site-a']);
    expect((await withOrg(db, 'a', o => o.tx.select().from(s.organization))).map(x => x.id)).toEqual(['a']);
  });
  it('asking for another organization by ID returns nothing', async () =>
    expect(await withOrg(db, 'a', o => o.tx.select().from(s.site).where(eq(s.site.orgId, 'b')))).toEqual([]));
  it('cannot write into another organization', async () => {
    await failsWith(withOrg(db, 'a', o => o.tx.insert(s.site).values(site('b', 'evil'))), /row-level security/);
    await failsWith(withOrg(db, 'a', o => o.tx.update(s.site).set({ orgId: 'b' })), /row-level security|foreign key/);
    expect(await withOrg(db, 'a', o => o.tx.update(s.site).set({ name: 'pwned' }).where(eq(s.site.id, 'site-b')).returning())).toEqual([]);
    expect(await withOrg(db, 'a', o => o.tx.delete(s.site).where(eq(s.site.id, 'site-b')).returning())).toEqual([]);
  });
  it('cannot reference another organization\'s row', async () =>
    failsWith(withOrg(db, 'a', o => o.tx.insert(s.unitType).values({ orgId: 'a', siteId: 'site-b', label: 'x' })), /foreign key/));
  it('the organization does not leak to the next transaction', async () => {
    await withOrg(db, 'a', async () => undefined);
    const r = await db.transaction(async tx => { await tx.execute(sql`set local role stowly_app`); return tx.select().from(s.site); });
    expect(r).toEqual([]);
  });
  it('every table with org_id has forced RLS', async () => {
    const r = await db.execute(sql`select c.relname from pg_class c join information_schema.columns i on i.table_name = c.relname and i.table_schema='public' and i.column_name='org_id' where c.relkind='r' and not (c.relrowsecurity and c.relforcerowsecurity)`) as unknown as { rows: unknown[] };
    expect(r.rows).toEqual([]);
  });
  it('audit events are append-only', async () => {
    await withOrg(db, 'a', o => audit(o, { actor: 'x', action: 'y', entity: 'z', entityId: '1' }));
    await failsWith(withOrg(db, 'a', o => o.tx.update(s.auditEvent).set({ actor: 'changed' })), /permission denied/);
    await failsWith(withOrg(db, 'a', o => o.tx.delete(s.auditEvent)), /permission denied/);
  });
  it('the app role cannot read global users', async () => failsWith(withOrg(db, 'a', o => o.tx.select().from(s.appUser)), /permission denied/));
  it('the worker role lists organization IDs and nothing more', async () => {
    expect(await listOrgIds(db)).toEqual(['a', 'b']);
    await failsWith(db.transaction(async tx => { await tx.execute(sql`set local role stowly_worker`); await tx.execute(sql`select name from organization`); }), /permission denied/);
    await failsWith(db.transaction(async tx => { await tx.execute(sql`set local role stowly_worker`); await tx.execute(sql`select * from site`); }), /permission denied/);
  });
  it('the app role cannot read signed links or channel identities', async () => {
    await failsWith(withOrg(db, 'a', o => o.tx.select().from(chat.signedLink)), /permission denied/);
    await failsWith(withOrg(db, 'a', o => o.tx.select().from(chat.channelIdentity)), /permission denied/);
  });
});
