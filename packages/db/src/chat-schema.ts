import { sql } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { appUser } from './schema.ts';

const id = () => text().primaryKey().default(sql`gen_random_uuid()::text`);
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const now = () => at().notNull().defaultNow();

export type Channel = 'in_app' | 'whatsapp' | 'email' | 'sms';
/** Channels a person links with an address and a code. */
export type LinkChannel = 'whatsapp' | 'email' | 'sms';

/** One thread per owner per organization, across every channel. */
export const conversation = pgTable('conversation', {
  id: id(), orgId: text().notNull(), userId: text().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.userId)]);

export const chatMessage = pgTable('chat_message', {
  id: id(), orgId: text().notNull(), conversationId: text().notNull(), role: text().$type<'owner' | 'ai'>().notNull(), channel: text().$type<Channel>().notNull(),
  /** Typed parts rendered by code; never LLM markup. */
  parts: jsonb().notNull(), text: text().notNull(), createdAt: now(),
});

/** A proposed change waiting for a YES from the same person. Single use, expires. */
export const pendingConfirmation = pgTable('pending_confirmation', {
  id: id(), orgId: text().notNull(), userId: text().notNull(), action: jsonb().notNull(), summary: text().notNull(), runId: text(),
  expiresAt: at().notNull(), usedAt: at(), outcome: text(), createdAt: now(),
});

/**
 * Global: looked up before the organization is known, so it has no org_id column and no RLS.
 * The organization-scoped role has no access to it.
 */
export const channelIdentity = pgTable('channel_identity', {
  id: id(), channel: text().$type<LinkChannel>().notNull(), address: text().notNull(), userId: text().notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  memberOrgId: text().notNull(), codeHash: text(), codeExpiresAt: at(), attempts: text().notNull().default('0'), verifiedAt: at(), createdAt: now(),
}, t => [unique().on(t.channel, t.address, t.memberOrgId)]);

/** Webhooks and email can deliver the same message twice; the first insert wins. */
export const inboundReceipt = pgTable('inbound_receipt', {
  id: id(), channel: text().notNull(), providerMessageId: text().notNull(), receivedAt: now(),
}, t => [unique().on(t.channel, t.providerMessageId)]);

export type ProactiveKind = 'plan_ready' | 'reminder' | 'weekly_report' | 'alert' | 'win' | 'street_plan' | 'unit_mix' | 'collections';
/** Messages the product starts. Queued here, then sent by the worker respecting quiet hours and the daily limit. */
export const proactiveMessage = pgTable('proactive_message', {
  id: id(), orgId: text().notNull(), userId: text().notNull(), kind: text().$type<ProactiveKind>().notNull(), urgent: boolean().notNull().default(false),
  parts: jsonb().notNull(), templateParams: jsonb().$type<string[]>().notNull(), refId: text(), dedupeKey: text().notNull(),
  dueAt: at().notNull(), status: text().$type<'queued' | 'sending' | 'sent' | 'merged' | 'cancelled' | 'failed'>().notNull().default('queued'),
  channel: text().$type<Channel>(), attempts: integer().notNull().default(0), lastError: text(), sentAt: at(), createdAt: now(),
}, t => [unique().on(t.orgId, t.dedupeKey)]);

/** How and when each approver wants to hear from the AI employee. */
export const ownerPreference = pgTable('owner_preference', {
  id: id(), orgId: text().notNull(), userId: text().notNull(), channel: text().$type<Channel>().notNull(), timeZone: text().notNull(),
  /** Minutes after local midnight. Quiet from start until end, wrapping past midnight. */
  quietStart: integer().notNull().default(21 * 60), quietEnd: integer().notNull().default(8 * 60), updatedAt: now(),
}, t => [unique().on(t.orgId, t.userId)]);

/**
 * Global, like channel_identity: the token is looked up before the organization is known.
 * Only a hash is stored. Single use, expiring, tied to one user; the role is still checked when it is used.
 */
export const signedLink = pgTable('signed_link', {
  id: id(), tokenHash: text().notNull().unique(), userId: text().notNull().references(() => appUser.id, { onDelete: 'cascade' }), memberOrgId: text().notNull(),
  payload: text().notNull(), purpose: text().$type<'command' | 'reply'>().notNull(), expiresAt: at().notNull(), usedAt: at(), createdAt: now(),
});
