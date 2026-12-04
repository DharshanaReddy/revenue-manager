import { and, eq } from 'drizzle-orm';
import { ev } from '@stowly/db';
import { checkWebhookUrl, emit, encrypt, newSecret, SUBSCRIBABLE, type OutgoingType } from '@stowly/events';
import { log, requireRole, WorkflowError, type Ctx } from './base.ts';

/** Owner only. Returns the signing secret once; afterwards only its encrypted form is stored. */
export async function addEndpoint(c: Ctx, master: string, a: { name: string; url: string; eventTypes: string[] }, resolve?: (h: string) => Promise<string[]>): Promise<{ id: string; secret: string }> {
  await requireRole(c, 'owner');
  const name = a.name.trim().slice(0, 60);
  if (!name) throw new WorkflowError('INVALID', 'Give the connection a name');
  const types = [...new Set(a.eventTypes)].filter((t): t is OutgoingType => (SUBSCRIBABLE as string[]).includes(t));
  if (!types.length) throw new WorkflowError('INVALID', 'Choose at least one event');
  const u = await checkWebhookUrl(a.url.trim(), resolve);
  if (!u.ok) throw new WorkflowError('INVALID', u.reason);
  const secret = newSecret();
  const [row] = await c.o.tx.insert(ev.webhookEndpoint).values({ orgId: c.o.orgId, name, url: u.url.toString(), eventTypes: types, secretEnc: encrypt(master, secret), createdBy: c.actor.kind === 'user' ? c.actor.userId : 'system', createdAt: c.now }).returning();
  await log(c, 'webhook.added', 'webhook_endpoint', row!.id, undefined, { eventTypes: types });
  return { id: row!.id, secret };
}
export async function removeEndpoint(c: Ctx, id: string): Promise<void> {
  await requireRole(c, 'owner');
  const r = await c.o.tx.delete(ev.webhookEndpoint).where(eq(ev.webhookEndpoint.id, id)).returning();
  if (!r.length) throw new WorkflowError('NOT_FOUND', 'Connection not found');
  await log(c, 'webhook.removed', 'webhook_endpoint', id);
}
/** Sends a test.ping to this endpoint only, through the normal outbox. */
export async function sendTestEvent(c: Ctx, id: string): Promise<void> {
  await requireRole(c, 'manager');
  const [e] = await c.o.tx.select().from(ev.webhookEndpoint).where(eq(ev.webhookEndpoint.id, id));
  if (!e) throw new WorkflowError('NOT_FOUND', 'Connection not found');
  await emit(c.o, 'test.ping', { message: `Test event for ${e.name}` }, { now: c.now, onlyEndpointId: id });
}
/** Puts a dead delivery back in the queue. */
export async function retryDelivery(c: Ctx, id: string): Promise<void> {
  await requireRole(c, 'manager');
  const r = await c.o.tx.update(ev.webhookDelivery).set({ status: 'pending', attempts: 0, nextAttemptAt: c.now }).where(and(eq(ev.webhookDelivery.id, id), eq(ev.webhookDelivery.status, 'dead'))).returning();
  if (!r.length) throw new WorkflowError('NOT_FOUND', 'Only failed deliveries can be retried');
}
/** Owner only. A new secret for events sent to us; the old one stops working at once. Shown once. */
export async function rotateInboundSecret(c: Ctx, master: string): Promise<string> {
  await requireRole(c, 'owner');
  const secret = newSecret();
  await c.o.tx.insert(ev.inboundSecret).values({ orgId: c.o.orgId, secretEnc: encrypt(master, secret), createdBy: c.actor.kind === 'user' ? c.actor.userId : 'system', createdAt: c.now })
    .onConflictDoUpdate({ target: [ev.inboundSecret.orgId], set: { secretEnc: encrypt(master, secret), createdAt: c.now } });
  await log(c, 'inbound_secret.rotated', 'inbound_secret', c.o.orgId);
  return secret;
}
