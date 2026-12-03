import { createHash, timingSafeEqual } from 'node:crypto';
import { listOrgIds, withOrg } from '@stowly/db';
import { health, type Health } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { clientIp, limits } from '@/lib/limits.ts';

export const dynamic = 'force-dynamic';

const GAUGES: Record<keyof Health, [string, string]> = {
  applyFailed: ['stowly_apply_failed_now', 'Rent changes currently in a failed state'],
  noticeFailed: ['stowly_notice_failed_now', 'Tenant notices currently failed or bounced'],
  staleSites: ['stowly_stale_sites_now', 'Sites whose data is out of date'],
  waitingForApproval: ['stowly_waiting_for_approval_now', 'Increases waiting for an owner'],
  openTasks: ['stowly_open_tasks_now', 'Manual tasks not yet done'],
  messagesFailed: ['stowly_owner_messages_failed_now', 'Messages to owners that gave up after retries'],
};
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/**
 * Prometheus metrics for monitoring. Off unless METRICS_TOKEN is set; then it needs that bearer token.
 * Totals across all organizations only: no organization IDs, names or tenant data.
 */
export async function GET(req: Request) {
  const token = process.env.METRICS_TOKEN;
  if (!token) return new Response('Not found', { status: 404 });
  if (!same(req.headers.get('authorization') ?? '', `Bearer ${token}`)) {
    const allowed = limits().metrics.take(clientIp(req.headers));
    return new Response(allowed ? 'Unauthorized' : 'Too many tries', { status: allowed ? 401 : 429 });
  }
  const { db, metrics } = await app();
  const total: Health = { applyFailed: 0, noticeFailed: 0, staleSites: 0, waitingForApproval: 0, openTasks: 0, messagesFailed: 0 };
  const orgs = await listOrgIds(db);
  for (const orgId of orgs) {
    const h = await withOrg(db, orgId, o => health({ o, actor: { kind: 'system' }, now: new Date() }));
    for (const k of Object.keys(total) as (keyof Health)[]) total[k] += h[k];
  }
  const gauges = [{ name: 'stowly_organizations', help: 'Organizations', value: orgs.length },
    ...(Object.keys(GAUGES) as (keyof Health)[]).map(k => ({ name: GAUGES[k][0], help: GAUGES[k][1], value: total[k] }))];
  return new Response(metrics.render(gauges), { headers: { 'content-type': 'text/plain; version=0.0.4', 'cache-control': 'no-store' } });
}
