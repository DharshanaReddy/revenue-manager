import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import { chat, ev, listOrgIds, s, withOrg, type OrgDb, type RootDb } from '@stowly/db';
import { decrypt, sign, SIGNATURE_HEADER } from './crypto.ts';
import { OUTGOING, type OutgoingPayload, type OutgoingType } from './schemas.ts';
import { checkWebhookUrl } from './url-safety.ts';

/**
 * Records an event in the caller's transaction, plus one pending delivery per subscribed endpoint.
 * If the change rolls back, so does the event. Invalid payloads throw: that is a bug, not data.
 */
export async function emit<T extends OutgoingType>(o: OrgDb, type: T, payload: OutgoingPayload<T>, opts: { now: Date; dedupeKey?: string; onlyEndpointId?: string }): Promise<string | null> {
  const def = OUTGOING[type];
  const data = def.schema.parse(payload);
  const [row] = await o.tx.insert(ev.outboxEvent).values({ orgId: o.orgId, type, version: def.version, payload: data, dedupeKey: opts.dedupeKey ?? null, occurredAt: opts.now, createdAt: opts.now }).onConflictDoNothing().returning();
  if (!row) return null;
  const endpoints = await o.tx.select().from(ev.webhookEndpoint).where(eq(ev.webhookEndpoint.active, true));
  const targets = endpoints.filter(e => (opts.onlyEndpointId ? e.id === opts.onlyEndpointId : e.eventTypes.includes(type)));
  if (targets.length) await o.tx.insert(ev.webhookDelivery).values(targets.map(e => ({ orgId: o.orgId, endpointId: e.id, eventId: row.id, nextAttemptAt: opts.now, createdAt: opts.now })));
  return row.id;
}

/** 1 minute, 5 minutes, 30 minutes, 2, 6, 12 and 24 hours; then the delivery is dead (kept, visible, retryable). */
export const BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000, 86_400_000];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;

export interface DeliverDeps {
  db: RootDb; now: () => Date; master: string; fetch: typeof fetch;
  resolve?: (host: string) => Promise<string[]>; log?: (e: string, d: Record<string, unknown>) => void; timeoutMs?: number;
}
export interface DeliverResult { delivered: number; failed: number; dead: number; announced: number }

/** Sends what is due for every organization. Claim, send outside the transaction, then record. */
export async function deliverEvents(d: DeliverDeps): Promise<DeliverResult> {
  const out: DeliverResult = { delivered: 0, failed: 0, dead: 0, announced: 0 };
  for (const orgId of await listOrgIds(d.db)) {
    const now = d.now();
    const jobs = await withOrg(d.db, orgId, async o => {
      const due = await o.tx.select({ del: ev.webhookDelivery, end: ev.webhookEndpoint, evt: ev.outboxEvent }).from(ev.webhookDelivery)
        .innerJoin(ev.webhookEndpoint, eq(ev.webhookEndpoint.id, ev.webhookDelivery.endpointId)).innerJoin(ev.outboxEvent, eq(ev.outboxEvent.id, ev.webhookDelivery.eventId))
        .where(and(inArray(ev.webhookDelivery.status, ['pending', 'sending']), lte(ev.webhookDelivery.nextAttemptAt, now), eq(ev.webhookEndpoint.active, true))).limit(200);
      for (const j of due) {
        const attempts = j.del.attempts + 1;
        // Claimed rows come back after the backoff if this process dies mid-send.
        await o.tx.update(ev.webhookDelivery).set({ status: 'sending', attempts, nextAttemptAt: new Date(now.getTime() + (BACKOFF_MS[attempts - 1] ?? BACKOFF_MS.at(-1)!)) }).where(eq(ev.webhookDelivery.id, j.del.id));
      }
      return due;
    });
    for (const j of jobs) {
      const attempts = j.del.attempts + 1;
      const body = JSON.stringify({ id: j.evt.id, type: j.evt.type, version: j.evt.version, occurredAt: j.evt.occurredAt.toISOString(), account: orgId, data: j.evt.payload });
      let status: number | null = null, error: string | null = null;
      const safe = await checkWebhookUrl(j.end.url, d.resolve);
      if (!safe.ok) error = `blocked: ${safe.reason}`;
      else {
        try {
          const r = await d.fetch(safe.url, {
            method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(d.timeoutMs ?? 10_000), body,
            headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: sign(decrypt(d.master, j.end.secretEnc), body, d.now().getTime()), 'stowly-event-id': j.evt.id, 'stowly-event-type': j.evt.type },
          });
          status = r.status;
          if (r.status < 200 || r.status >= 300) error = `HTTP ${r.status}`;
        } catch (e) { error = e instanceof Error ? e.name : 'Error'; }
      }
      await withOrg(d.db, orgId, async o => {
        if (!error) {
          await o.tx.update(ev.webhookDelivery).set({ status: 'delivered', lastStatus: status, lastError: null, deliveredAt: d.now() }).where(eq(ev.webhookDelivery.id, j.del.id));
          out.delivered++;
          return;
        }
        const dead = attempts >= MAX_ATTEMPTS;
        await o.tx.update(ev.webhookDelivery).set({ status: dead ? 'dead' : 'pending', lastStatus: status, lastError: error.slice(0, 200) }).where(eq(ev.webhookDelivery.id, j.del.id));
        if (dead) out.dead++; else out.failed++;
        d.log?.(dead ? 'webhook.dead' : 'webhook.failed', { orgId, endpointId: j.end.id, eventId: j.evt.id, attempts, statusCode: status });
      });
    }
    out.announced += await withOrg(d.db, orgId, o => announceHandOffs(o, now));
  }
  return out;
}

/**
 * Shows hand-offs in chat, only once the receiving system actually accepted them:
 * "Flagged 3 at-risk tenants to Retention desk ✓".
 */
async function announceHandOffs(o: OrgDb, now: Date): Promise<number> {
  const rows = await o.tx.select({ del: ev.webhookDelivery, end: ev.webhookEndpoint }).from(ev.webhookDelivery)
    .innerJoin(ev.webhookEndpoint, eq(ev.webhookEndpoint.id, ev.webhookDelivery.endpointId)).innerJoin(ev.outboxEvent, eq(ev.outboxEvent.id, ev.webhookDelivery.eventId))
    .where(and(eq(ev.webhookDelivery.status, 'delivered'), isNull(ev.webhookDelivery.announcedAt), eq(ev.outboxEvent.type, 'revenue.tenant_at_risk_after_increase')));
  if (!rows.length) return 0;
  const byEndpoint = new Map<string, { name: string; ids: string[] }>();
  for (const r of rows) { const g = byEndpoint.get(r.end.id) ?? { name: r.end.name, ids: [] }; g.ids.push(r.del.id); byEndpoint.set(r.end.id, g); }
  const people = await o.tx.select().from(s.membership).where(or(eq(s.membership.role, 'owner'), eq(s.membership.role, 'manager')));
  for (const g of byEndpoint.values()) {
    const n = g.ids.length;
    const parts = [{ type: 'result', label: `Flagged ${n} at-risk tenant${n === 1 ? '' : 's'} to ${g.name}` }];
    for (const p of people) {
      const [conv] = await o.tx.insert(chat.conversation).values({ orgId: o.orgId, userId: p.userId }).onConflictDoUpdate({ target: [chat.conversation.orgId, chat.conversation.userId], set: { userId: p.userId } }).returning();
      await o.tx.insert(chat.chatMessage).values({ orgId: o.orgId, conversationId: conv!.id, role: 'ai', channel: 'in_app', parts, text: `✓ ${parts[0]!.label}`, createdAt: now });
    }
    await o.tx.update(ev.webhookDelivery).set({ announcedAt: now }).where(inArray(ev.webhookDelivery.id, g.ids));
  }
  return byEndpoint.size;
}
