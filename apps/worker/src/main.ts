/**
 * The background worker for deployments with Postgres. pg-boss keeps exactly one tick running at a time
 * across every worker instance ('exclusive' queues), and survives restarts.
 * Needs Node 22.12 or newer (pg-boss's requirement) and DATABASE_URL.
 *
 *   npm run worker
 */
import { join } from 'node:path';
import { PgBoss } from 'pg-boss';
import { AnthropicLlm } from '@stowly/assistant';
import { MockConnector, mockData } from '@stowly/connectors';
import { localDate } from '@stowly/core';
import { migratePg, openPg } from '@stowly/db';
import { tick, type JobDeps } from '@stowly/jobs';
import { Logger, Metrics } from '@stowly/ops';

try { process.loadEnvFile(join(import.meta.dirname, '..', '..', '..', '.env')); } catch { /* optional */ }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is required for the worker. Locally without Postgres, the dev server runs the jobs itself.'); process.exit(1); }

const log = new Logger(l => console.log(l), new Metrics(), { service: 'worker' });
await migratePg(url);
const { db, close } = openPg(url);
const deps: JobDeps = {
  db, log, now: () => new Date(),
  // No storage-software connector or tenant email provider is configured yet:
  // rent changes become manual tasks, and approved notices wait instead of pretending to send.
  connector: new MockConnector(mockData(localDate(new Date(), 'UTC')), false),
  mailer: null,
  llm: process.env.ANTHROPIC_API_KEY ? new AnthropicLlm() : null,
  master: process.env.AUTH_SECRET,
  offerLinks: process.env.AUTH_SECRET && process.env.APP_URL ? { baseUrl: process.env.APP_URL, secret: process.env.AUTH_SECRET } : undefined,
};

const boss = new PgBoss(url);
boss.on('error', e => log.error('queue.error', e));
await boss.start();
for (const name of ['tick', 'daily']) if (!(await boss.getQueue(name))) await boss.createQueue(name, { policy: 'exclusive' });
await boss.schedule('tick', '*/5 * * * *');
await boss.schedule('daily', '15 3 * * *');
await boss.work('tick', async () => { await tick(deps); });
await boss.work('daily', async () => { await tick(deps, { daily: true }); });
log.event('worker.started', {});

const shutdown = async () => {
  log.event('worker.stopping', {});
  await boss.stop({ graceful: true, timeout: 30_000 });
  await close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
