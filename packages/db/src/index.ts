import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import pg from 'pg';
import * as schema from './schema.ts';

export * as s from './schema.ts';
export * as authTables from './auth-schema.ts';
export * as chat from './chat-schema.ts';
export type { Role, RecStatus } from './schema.ts';

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;
/** Unscoped handle. Only for migrations, auth lookups, creating organizations, and listing organization IDs for the worker. */
export type RootDb = AnyDb & { readonly __root?: true };
/** Organization-scoped transaction: the only handle workflows accept. */
export interface OrgDb { readonly orgId: string; readonly tx: AnyDb }

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
export function migrationStatements(): string[] {
  return readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
    .flatMap(f => readFileSync(dir + f, 'utf8').split('--> statement-breakpoint'));
}

let template: Promise<Blob> | undefined;
/** A fresh in-memory Postgres, cloned from one migrated copy. */
export async function openTestDb(): Promise<{ db: RootDb; close: () => Promise<void> }> {
  template ??= (async () => {
    const t = await PGlite.create();
    for (const q of migrationStatements()) if (q.trim()) await t.exec(q);
    const dump = await t.dumpDataDir('none');
    await t.close();
    return dump;
  })();
  const client = await PGlite.create({ loadDataDir: await template });
  return { db: drizzlePglite(client, { schema, casing: 'snake_case' }) as unknown as RootDb, close: () => client.close() };
}
export function openPg(url: string): { db: RootDb; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: url });
  return { db: drizzlePg(pool, { schema, casing: 'snake_case' }) as unknown as RootDb, close: () => pool.end() };
}
/** Applies each migration file once, in order. */
export async function migratePg(url: string): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('create table if not exists _migration (name text primary key)');
    for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
      if ((await c.query('select 1 from _migration where name=$1', [f])).rowCount) continue;
      await c.query('begin');
      try {
        for (const q of readFileSync(dir + f, 'utf8').split('--> statement-breakpoint')) if (q.trim()) await c.query(q);
        await c.query('insert into _migration values ($1)', [f]);
        await c.query('commit');
      } catch (e) { await c.query('rollback'); throw e; }
    }
  } finally { await c.end(); }
}

/**
 * Runs `fn` as the non-owner role with the organization set for this transaction only.
 * Without it the app role sees no rows, so a forgotten filter fails closed.
 */
export async function withOrg<T>(db: RootDb, orgId: string, fn: (o: OrgDb) => Promise<T>): Promise<T> {
  if (!orgId) throw new Error('orgId is required');
  return db.transaction(async tx => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    await tx.execute(sql`set local role stowly_app`);
    return fn({ orgId, tx: tx as unknown as AnyDb });
  });
}
/** Transaction-scoped lock so two runs for one organization never overlap. */
export async function lockOrg(o: OrgDb, purpose: string): Promise<void> {
  await o.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${o.orgId + ':' + purpose}, 0))`);
}
export async function audit(o: OrgDb, e: { actor: string; action: string; entity: string; entityId: string; before?: unknown; after?: unknown; at?: Date }): Promise<void> {
  await o.tx.insert(schema.auditEvent).values({ orgId: o.orgId, ...e });
}

/** The worker's only cross-organization read: the list of organization IDs. Each one is then processed with withOrg. */
export async function listOrgIds(db: RootDb): Promise<string[]> {
  return db.transaction(async tx => {
    await tx.execute(sql`set local role stowly_worker`);
    const r = await tx.execute(sql`select id from organization order by id`) as unknown as { rows: { id: string }[] };
    return r.rows.map(x => x.id);
  });
}
