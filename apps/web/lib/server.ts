import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AnthropicLlm, noLlm, type Llm } from '@stowly/assistant';
import { createAuth, type AuthMail } from '@stowly/auth';
import { MockConnector, mockData } from '@stowly/connectors';
import { localDate } from '@stowly/core';
import { migratePg, openLocalDb, openPg, type RootDb } from '@stowly/db';
import type { Deps } from '@stowly/conversation';
import { Logger, Metrics } from '@stowly/ops';

/** Server-only wiring. One instance per process, kept across hot reloads in development. */
export interface App { db: RootDb; auth: ReturnType<typeof createAuth>; llm: Llm; deps: () => Deps; baseUrl: string; log: Logger; metrics: Metrics }

export function repoRoot(): string {
  for (let d = process.cwd(), i = 0; i < 8; i++, d = dirname(d)) if (existsSync(join(d, 'packages', 'db', 'migrations'))) return d;
  throw new Error('Run from inside the repository');
}
function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return v;
}

async function boot(): Promise<App> {
  const url = process.env.DATABASE_URL;
  let db: RootDb;
  if (url) { await migratePg(url); db = openPg(url).db; }
  else db = (await openLocalDb(process.env.LOCAL_DB_DIR ?? join(repoRoot(), '.data', 'pglite'))).db;
  const baseUrl = process.env.APP_URL ?? 'http://localhost:3000';
  const sendMail = async (m: AuthMail) => {
    // No email provider is connected yet. In development the link is printed so you can open it.
    if (process.env.NODE_ENV !== 'production') console.info(`[auth mail] ${m.kind} for ${m.to}: ${m.url}`);
    else throw new Error('No email provider is configured');
  };
  const auth = createAuth(db, { secret: env('AUTH_SECRET'), baseURL: baseUrl, sendMail, ipHeader: process.env.CLIENT_IP_HEADER });
  const llm: Llm = process.env.ANTHROPIC_API_KEY ? new AnthropicLlm() : noLlm;
  // No storage-software connector is configured, so rent changes become manual tasks (read-only mock).
  const connector = new MockConnector(mockData(localDate(new Date(), 'UTC')), false);
  // Structured JSON lines with IDs only; the same events feed the metrics endpoint.
  const metrics = new Metrics(), log = new Logger(l => console.log(l), metrics, { service: 'web' });
  return { db, auth, llm, baseUrl, log, metrics, deps: () => ({ db, llm, connector, now: () => new Date(), log: log.asSink }) };
}

const g = globalThis as unknown as { __stowly?: Promise<App> };
export function app(): Promise<App> {
  g.__stowly ??= boot().catch(e => { g.__stowly = undefined; throw e; });
  return g.__stowly;
}
