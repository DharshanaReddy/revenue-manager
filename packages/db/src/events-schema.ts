import { sql } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';

const id = () => text().primaryKey().default(sql`gen_random_uuid()::text`);
const org = () => text().notNull();
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const now = () => at().notNull().defaultNow();

/**
 * Transactional outbox: written in the same transaction as the change that caused it,
 * so a rolled-back change emits nothing. Payloads carry IDs and unit labels, never tenant contact details.
 */
export const outboxEvent = pgTable('outbox_event', {
  id: id(), orgId: org(), type: text().notNull(), version: integer().notNull(), payload: jsonb().notNull(),
  /** Optional: makes an emit idempotent (e.g. one weekly-metrics event per week). */
  dedupeKey: text(), occurredAt: at().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.dedupeKey)]);

/** An outside system that receives this organization's events. The signing secret is stored encrypted. */
export const webhookEndpoint = pgTable('webhook_endpoint', {
  id: id(), orgId: org(), name: text().notNull(), url: text().notNull(), eventTypes: jsonb().$type<string[]>().notNull(),
  secretEnc: text().notNull(), active: boolean().notNull().default(true), createdBy: text().notNull(), createdAt: now(),
});

/** One per event per endpoint. Retried with backoff; 'dead' after the last attempt (the dead-letter list). */
export const webhookDelivery = pgTable('webhook_delivery', {
  id: id(), orgId: org(), endpointId: text().notNull(), eventId: text().notNull(),
  status: text().$type<'pending' | 'sending' | 'delivered' | 'dead'>().notNull().default('pending'),
  attempts: integer().notNull().default(0), nextAttemptAt: at().notNull(), lastStatus: integer(), lastError: text(), deliveredAt: at(),
  /** Set once the owner has been shown this hand-off in chat. */
  announcedAt: at(), createdAt: now(),
}, t => [unique().on(t.endpointId, t.eventId)]);

/** This organization's secret for events sent to us. Stored encrypted. */
export const inboundSecret = pgTable('inbound_secret', {
  id: id(), orgId: org(), secretEnc: text().notNull(), createdBy: text().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId)]);

/** Every accepted inbound event, once: the sender's event ID is the idempotency key. */
export const inboundEvent = pgTable('inbound_event', {
  id: id(), orgId: org(), eventId: text().notNull(), type: text().notNull(), payload: jsonb().notNull(), result: jsonb(), receivedAt: now(),
}, t => [unique().on(t.orgId, t.eventId)]);

/** Outside signals about a tenant (D33). Used by plans for 90 days: arrears exclude, the others count as high risk. */
export const tenantSignal = pgTable('tenant_signal', {
  id: id(), orgId: org(), tenantId: text().notNull(), kind: text().$type<'delinquent' | 'move_out_requested' | 'complaint_logged'>().notNull(),
  source: text().notNull(), at: at().notNull(), until: at().notNull(),
});
