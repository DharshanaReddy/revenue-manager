import { eq } from 'drizzle-orm';
import { ev, withOrg } from '@stowly/db';
import { decrypt, parseInbound, SIGNATURE_HEADER, verify } from '@stowly/events';
import { consumeInbound } from '@stowly/workflows';
import { app } from '@/lib/server.ts';
import { limits } from '@/lib/limits.ts';

export const dynamic = 'force-dynamic';
const MAX_BYTES = 64 * 1024;

/**
 * Events from outside systems, per organization. Order: size limit, rate limit, signature (with a
 * 5-minute timestamp window against replays), then schema, then the event ID as idempotency key.
 * Nothing about the request is trusted before the signature checks out.
 */
export async function POST(req: Request, ctx: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await ctx.params;
  if (!/^[\w-]{1,64}$/.test(orgId)) return Response.json({ error: 'not_found' }, { status: 404 });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return Response.json({ error: 'too_large' }, { status: 413 });
  if (!limits().inbound.take(orgId)) return Response.json({ error: 'slow_down' }, { status: 429 });
  const body = await req.text();
  if (body.length > MAX_BYTES) return Response.json({ error: 'too_large' }, { status: 413 });
  const a = await app();
  const [sec] = await withOrg(a.db, orgId, o => o.tx.select().from(ev.inboundSecret).where(eq(ev.inboundSecret.orgId, orgId)));
  // Same answer for an unknown organization and a bad signature, so this can't be used to find organizations.
  const v = sec ? verify(decrypt(process.env.AUTH_SECRET!, sec.secretEnc), body, req.headers.get(SIGNATURE_HEADER), Date.now()) : { ok: false as const, reason: 'missing' as const };
  if (!v.ok) { a.log.event('inbound_event.refused', { reason: v.reason }); return Response.json({ error: 'bad_signature' }, { status: 401 }); }
  const p = parseInbound(body);
  if (!p.ok) return Response.json({ error: p.error }, { status: 400 });
  const r = await withOrg(a.db, orgId, o => consumeInbound({ o, actor: { kind: 'system' }, now: new Date() }, p));
  a.log.event('inbound_event.accepted', { orgId, type: p.type, status: r.status });
  return Response.json(r, { status: r.status === 'duplicate' ? 200 : 202 });
}
