import { withOrg } from '@stowly/db';
import { exportTenant, isWorkflowError } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { viewer } from '@/lib/session.ts';
import { limits } from '@/lib/limits.ts';

export const dynamic = 'force-dynamic';

/** Owner only (checked by the workflow): downloads everything held about one tenant as JSON. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const v = await viewer();
  const m = v?.twoFactor ? v.memberships[0] : undefined;
  if (!v || !m) return new Response('Sign in first', { status: 401 });
  if (!limits().export.take(v.userId)) return new Response('Too many exports. Try again later.', { status: 429 });
  if (!/^[\w-]{1,64}$/.test(id)) return new Response('Not found', { status: 404 });
  const { db, log } = await app();
  try {
    const data = await withOrg(db, m.orgId, o => exportTenant({ o, actor: { kind: 'user', userId: v.userId }, now: new Date() }, id));
    log.event('tenant.exported', { orgId: m.orgId, tenantId: id, userId: v.userId });
    return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="tenant-${data.tenant.yourTenantId.replace(/[^\w-]/g, '_')}.json"`, 'cache-control': 'no-store' } });
  } catch (e) {
    if (isWorkflowError(e)) return new Response(e.code === 'FORBIDDEN' ? 'Only an owner can export tenant data' : 'Not found', { status: e.code === 'FORBIDDEN' ? 403 : 404 });
    throw e;
  }
}
