import { sql } from 'drizzle-orm';
import { jsonb, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { appUser } from './schema.ts';

const id = () => text().primaryKey().default(sql`gen_random_uuid()::text`);
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const now = () => at().notNull().defaultNow();

export type Channel = 'in_app' | 'whatsapp' | 'email';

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
  id: id(), channel: text().$type<'whatsapp' | 'email'>().notNull(), address: text().notNull(), userId: text().notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  memberOrgId: text().notNull(), codeHash: text(), codeExpiresAt: at(), attempts: text().notNull().default('0'), verifiedAt: at(), createdAt: now(),
}, t => [unique().on(t.channel, t.address, t.memberOrgId)]);

/** Webhooks and email can deliver the same message twice; the first insert wins. */
export const inboundReceipt = pgTable('inbound_receipt', {
  id: id(), channel: text().notNull(), providerMessageId: text().notNull(), receivedAt: now(),
}, t => [unique().on(t.channel, t.providerMessageId)]);
