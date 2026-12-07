import { sql } from 'drizzle-orm';
import { boolean, date, foreignKey, integer, jsonb, pgTable, text, timestamp, uniqueIndex, unique, doublePrecision, bigint } from 'drizzle-orm/pg-core';
import type { BatchForecast, Currency, Goal, MoveOutTable, ReasonCode, RiskBand, Settings } from '@stowly/core';

/**
 * Every table with an org_id column gets forced row-level security in the 0001 migration.
 * Composite (org_id, id) foreign keys mean a row can never reference another organization's row.
 */
const id = () => text().primaryKey().default(sql`gen_random_uuid()::text`);
const org = () => text().notNull();
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const now = () => at().notNull().defaultNow();
const day = () => date({ mode: 'string' });
const money = () => bigint({ mode: 'number' });

export type Role = 'owner' | 'manager' | 'viewer';
export type RecStatus =
  | 'draft' | 'pending_approval' | 'approved' | 'edited' | 'rejected' | 'expired' | 'invalidated' | 'held' | 'deferred'
  | 'awaiting_mail_confirmation' | 'notice_failed' | 'notice_sent' | 'awaiting_manual_apply' | 'applied' | 'apply_failed' | 'cancelled' | 'reverted';

export const organization = pgTable('organization', {
  id: id(), name: text().notNull(), currency: text().$type<Currency>().notNull(), locale: text().notNull(), aiName: text().notNull(),
  featureEnabled: boolean().notNull().default(false), paused: boolean().notNull().default(false), createdAt: now(),
});
/** Global identity. Access to an organization only ever comes from a membership row. */
export const appUser = pgTable('app_user', {
  id: id(), email: text().notNull().unique(), name: text(), emailVerified: boolean().notNull().default(false), image: text(),
  twoFactorEnabled: boolean().notNull().default(false), createdAt: now(), updatedAt: now(),
});

export const membership = pgTable('membership', {
  id: id(), orgId: org().references(() => organization.id), userId: text().notNull().references(() => appUser.id), role: text().$type<Role>().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.userId)]);

export const auditEvent = pgTable('audit_event', {
  id: id(), orgId: org(), actor: text().notNull(), action: text().notNull(), entity: text().notNull(), entityId: text().notNull(),
  before: jsonb(), after: jsonb(), at: now(),
});

export const site = pgTable('site', {
  id: id(), orgId: org().references(() => organization.id), externalId: text().notNull(), name: text().notNull(), address: text().notNull(),
  timeZone: text().notNull(), jurisdiction: text().notNull(), contact: text().notNull(),
  noticeDays: integer(), noticeConfirmedBy: text(), noticeConfirmedAt: at(), requiresMail: boolean().notNull().default(false),
  dataAsOf: at(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.externalId)]);

export const unitType = pgTable('unit_type', {
  id: id(), orgId: org(), siteId: text().notNull(), label: text().notNull(), streetRate: money(), area: text(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.siteId, t.label), foreignKey({ columns: [t.orgId, t.siteId], foreignColumns: [site.orgId, site.id] })]);

export const unit = pgTable('unit', {
  id: id(), orgId: org(), siteId: text().notNull(), unitTypeId: text().notNull(), externalId: text().notNull(), label: text().notNull(),
  status: text().$type<'occupied' | 'vacant' | 'out_of_service'>().notNull(),
  /** The data date when the status last changed (D41). Null until a change is seen. */
  statusSince: day(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.siteId, t.externalId),
  foreignKey({ columns: [t.orgId, t.siteId], foreignColumns: [site.orgId, site.id] }),
  foreignKey({ columns: [t.orgId, t.unitTypeId], foreignColumns: [unitType.orgId, unitType.id] })]);

export const tenant = pgTable('tenant', {
  id: id(), orgId: org(), externalId: text().notNull(), name: text().notNull(), email: text(), postalAddress: text(), erasedAt: at(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.externalId)]);

export const lease = pgTable('lease', {
  id: id(), orgId: org(), siteId: text().notNull(), unitId: text().notNull(), tenantId: text().notNull(), externalId: text().notNull(),
  moveInDate: day(), moveOutDate: day(), currentRent: money(), billingDay: integer(),
  status: text().$type<'active' | 'ended' | 'missing_from_import'>().notNull(),
  onPromo: boolean().notNull().default(false), promoEndDate: day(), delinquent: boolean(), latePaymentLast6m: boolean(),
  /** From the operator's system (D48), never estimated. Null: not supplied. */
  balanceDue: money(), pastDueSince: day(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.siteId, t.externalId),
  foreignKey({ columns: [t.orgId, t.siteId], foreignColumns: [site.orgId, site.id] }),
  foreignKey({ columns: [t.orgId, t.unitId], foreignColumns: [unit.orgId, unit.id] }),
  foreignKey({ columns: [t.orgId, t.tenantId], foreignColumns: [tenant.orgId, tenant.id] })]);

export const rateHistory = pgTable('rate_history', {
  id: id(), orgId: org(), leaseId: text().notNull(), oldRent: money(), newRent: money().notNull(), effectiveDate: day().notNull(),
  source: text().$type<'imported' | 'this_product' | 'manual'>().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.leaseId, t.effectiveDate, t.newRent), foreignKey({ columns: [t.orgId, t.leaseId], foreignColumns: [lease.orgId, lease.id] })]);

/** site_id null = organization-wide; otherwise a partial override. */
export const revenueSettings = pgTable('revenue_settings', {
  id: id(), orgId: org(), siteId: text(), goal: text().$type<Goal>(), values: jsonb().$type<Partial<Settings>>().notNull(), updatedAt: now(),
}, t => [unique().on(t.orgId, t.siteId).nullsNotDistinct(), foreignKey({ columns: [t.orgId, t.siteId], foreignColumns: [site.orgId, site.id] })]);

export const run = pgTable('run', {
  id: id(), orgId: org(), period: text().notNull(), sequence: integer().notNull(), trigger: text().$type<'schedule' | 'manual'>().notNull(),
  status: text().$type<'completed' | 'superseded'>().notNull(), mode: text().$type<Settings['mode']>().notNull(),
  engineVersion: text().notNull(), forecastVersion: text().notNull(), seed: text().notNull(), inputHash: text().notNull(),
  settingsSnapshot: jsonb().notNull(), moveOutTable: jsonb().$type<MoveOutTable>().notNull(), counts: jsonb().$type<Record<string, number>>().notNull(),
  forecast: jsonb().$type<BatchForecast>().notNull(), expiresAt: at().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.period, t.sequence)]);

export const recommendation = pgTable('rate_recommendation', {
  id: id(), orgId: org(), runId: text().notNull(), leaseId: text().notNull(), unitId: text().notNull(), siteId: text().notNull(), tenantId: text().notNull(),
  currentRent: money().notNull(), streetRateAtCalc: money().notNull(), proposedRent: money().notNull(), delta: money().notNull(), deltaBp: integer().notNull(),
  reasonCodes: jsonb().$type<ReasonCode[]>().notNull(), explanation: text().notNull(), explanationSource: text().$type<'template' | 'llm'>().notNull().default('template'), explanationPrompt: text(), riskScore: integer().notNull(), riskBand: text().$type<RiskBand>().notNull(),
  paymentHistoryUnknown: boolean().notNull(), expectedMoveOutProb: doublePrecision().notNull(), expectedNet12m: money().notNull(),
  engineVersion: text().notNull(), forecastVersion: text().notNull(),
  status: text().$type<RecStatus>().notNull(), statusReason: text(), heldFrom: text().$type<RecStatus>(),
  effectiveDate: day(), noticeScheduledAt: at(), noticeSentAt: at(), noticeId: text(), decidedBy: text(), decidedAt: at(), editedFromRent: money(),
  appliedAt: at(), applyAttempts: integer().notNull().default(0), nextAttemptAt: at(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.leaseId, t.runId),
  foreignKey({ columns: [t.orgId, t.runId], foreignColumns: [run.orgId, run.id] }),
  foreignKey({ columns: [t.orgId, t.leaseId], foreignColumns: [lease.orgId, lease.id] }),
  // At most one live increase per lease, enforced by the database.
  uniqueIndex('one_live_increase_per_lease').on(t.orgId, t.leaseId).where(sql`status in ('pending_approval','approved','edited','held','awaiting_mail_confirmation','notice_sent','awaiting_manual_apply','apply_failed')`)]);

export const leaseSkip = pgTable('lease_skip', {
  id: id(), orgId: org(), runId: text().notNull(), leaseId: text().notNull(), reason: text().notNull(), detail: text(),
}, t => [unique().on(t.orgId, t.leaseId, t.runId), foreignKey({ columns: [t.orgId, t.runId], foreignColumns: [run.orgId, run.id] })]);

export const holdoutAssignment = pgTable('holdout_assignment', {
  id: id(), orgId: org(), runId: text().notNull(), leaseId: text().notNull(), tenantId: text().notNull(), group: text('group_name').$type<'treatment' | 'control'>().notNull(),
  stratum: text().notNull(), randomized: boolean().notNull(), riskBand: text().$type<RiskBand>().notNull(), baselineRent: money().notNull(), tableProb: doublePrecision().notNull(),
  startsOn: day().notNull(), endsOn: day().notNull(),
}, t => [unique().on(t.orgId, t.runId, t.leaseId), foreignKey({ columns: [t.orgId, t.leaseId], foreignColumns: [lease.orgId, lease.id] })]);

export const outcome = pgTable('outcome', {
  id: id(), orgId: org(), runId: text().notNull(), leaseId: text().notNull(), group: text('group_name').$type<'treatment' | 'control'>().notNull(),
  checkpoint: integer().notNull(), stillTenant: boolean().notNull(), rentBilled: money().notNull(), movedOutDate: day(), recordedAt: now(),
}, t => [unique().on(t.orgId, t.runId, t.leaseId, t.checkpoint), foreignKey({ columns: [t.orgId, t.leaseId], foreignColumns: [lease.orgId, lease.id] })]);

export const calibrationVersion = pgTable('calibration_version', { id: id(), orgId: org(), table: jsonb('move_out_table').$type<MoveOutTable>().notNull(), createdAt: now() });

export const noticeTemplate = pgTable('notice_template', {
  id: id(), orgId: org(), jurisdiction: text().notNull(), kind: text().$type<'increase' | 'correction' | 'reminder'>().notNull(), version: integer().notNull(),
  subject: text().notNull(), greeting: text().notNull(), closing: text().notNull(),
  /** Locked block. Empty until the operator supplies wording; this product writes no legal text. */
  requiredWording: text().notNull().default(''), createdAt: now(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.jurisdiction, t.kind, t.version)]);

export const notice = pgTable('notice', {
  id: id(), orgId: org(), runId: text().notNull(), siteId: text().notNull(), tenantId: text().notNull(), templateId: text().notNull(),
  kind: text().$type<'increase' | 'correction' | 'offer_confirmation'>().notNull(), batchKey: text().notNull(), channel: text().$type<'email' | 'mail'>().notNull(), body: text().notNull(), subject: text().notNull(),
  status: text().$type<'queued' | 'accepted' | 'bounced' | 'failed' | 'awaiting_mail' | 'mailed' | 'superseded'>().notNull(),
  attempts: integer().notNull().default(0), nextAttemptAt: at(), providerId: text(), lastError: text(), sentAt: at(), createdAt: now(),
  /** Notice-style experiment (D36): which style, whether it was randomly assigned, and its stratum (site and risk band). */
  style: text().$type<'plain' | 'value'>().notNull().default('plain'), styleRandomized: boolean().notNull().default(false), styleStratum: text(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.batchKey),
  foreignKey({ columns: [t.orgId, t.tenantId], foreignColumns: [tenant.orgId, tenant.id] }),
  foreignKey({ columns: [t.orgId, t.templateId], foreignColumns: [noticeTemplate.orgId, noticeTemplate.id] })]);

export const manualTask = pgTable('manual_task', {
  id: id(), orgId: org(), recommendationId: text(), noticeId: text(), kind: text().$type<'apply_rent' | 'restore_rent' | 'mail_notice' | 'fresh_data' | 'review_signal' | 'street_rate' | 'offer'>().notNull(),
  dedupeKey: text().notNull(), status: text().$type<'open' | 'done' | 'cancelled'>().notNull().default('open'), detail: jsonb(), doneBy: text(), doneAt: at(), createdAt: now(),
}, t => [unique().on(t.orgId, t.dedupeKey)]);

export const importBatch = pgTable('import_batch', {
  id: id(), orgId: org(), kind: text().notNull(), rows: integer().notNull(), dataAsOf: at().notNull(), by: text('imported_by').notNull(), at: now(),
});

/** True statements about the facility for value-framed notices. Only the owner writes them; only approved ones are used. */
export const valuePoint = pgTable('value_point', {
  id: id(), orgId: org(), text: text().notNull(), position: integer().notNull(), approved: boolean().notNull().default(false),
  createdBy: text().notNull(), approvedBy: text(), approvedAt: at(), createdAt: now(),
});

/** Occupancy per unit type per day (D41): taken at every import and daily, for trends. */
export const occupancySnapshot = pgTable('occupancy_snapshot', {
  id: id(), orgId: org(), siteId: text().notNull(), unitTypeId: text().notNull(), day: day().notNull(), occupied: integer().notNull(), rentable: integer().notNull(),
}, t => [unique().on(t.orgId, t.unitTypeId, t.day)]);

/** The owner's minimum and maximum street rate per unit type (D40). */
export const streetRateLimit = pgTable('street_rate_limit', {
  id: id(), orgId: org(), unitTypeId: text().notNull(), min: money().notNull(), max: money().notNull(), source: text().$type<'default' | 'owner'>().notNull(), setBy: text().notNull(), setAt: now(),
}, t => [unique().on(t.orgId, t.unitTypeId)]);

export type StreetStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'expired' | 'superseded' | 'applied' | 'awaiting_manual_apply' | 'apply_failed';
/** One suggested street-rate change, decided by a person (D39). */
export const streetRecommendation = pgTable('street_rate_recommendation', {
  id: id(), orgId: org(), period: text().notNull(), siteId: text().notNull(), unitTypeId: text().notNull(),
  currentRate: money().notNull(), proposedRate: money().notNull(), delta: money().notNull(), deltaBp: integer().notNull(),
  reasons: jsonb().$type<string[]>().notNull(), explanation: text().notNull(), signals: jsonb().notNull(), version: text().notNull(),
  status: text().$type<StreetStatus>().notNull(), decidedBy: text(), decidedAt: at(), appliedAt: at(), applyAttempts: integer().notNull().default(0), lastError: text(), createdAt: now(),
});

/** Every street-rate change that took effect, from this product or an import. */
export const streetRateChange = pgTable('street_rate_change', {
  id: id(), orgId: org(), unitTypeId: text().notNull(), oldRate: money(), newRate: money().notNull(), on: day().notNull(), source: text().$type<'this_product' | 'imported'>().notNull(), recommendationId: text(), createdAt: now(),
});


export type OfferStatus = 'not_offered' | 'queued' | 'sent' | 'failed' | 'accepted' | 'confirmed' | 'not_taken' | 'expired' | 'withdrawn';
export type OfferChoice = { kind: 'prepay'; months: number; newRent: number; upfront: number } | { kind: 'move'; unitTypeId: string; label: string; newRent: number };
/**
 * Retention offers (D42). One row per eligible increase, offered or not, so the two groups can be compared.
 * The original increase stands until the owner confirms an accepted offer.
 */
export const retentionOffer = pgTable('retention_offer', {
  id: id(), orgId: org(), recommendationId: text().notNull(), leaseId: text().notNull(), tenantId: text().notNull(), siteId: text().notNull(), runId: text().notNull(),
  group: text('group_name').$type<'offered' | 'not_offered'>().notNull(), stratum: text().notNull(), randomized: boolean().notNull(),
  options: jsonb().$type<OfferChoice[]>().notNull(), chosen: jsonb().$type<OfferChoice>(), status: text().$type<OfferStatus>().notNull(), closesOn: day().notNull(),
  attempts: integer().notNull().default(0), nextAttemptAt: at(), providerId: text(), lastError: text(), sentAt: at(), acceptedAt: at(),
  decidedBy: text(), decidedAt: at(), letterId: text(), version: text().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.recommendationId),
  foreignKey({ columns: [t.orgId, t.recommendationId], foreignColumns: [recommendation.orgId, recommendation.id] })]);

/**
 * A competitor's price, entered by the owner (D45): who, what, how much, where it was seen and when.
 * Matched by the owner to one of their own unit types. Used only by this organization's own engine.
 */
export const competitorPrice = pgTable('competitor_price', {
  id: id(), orgId: org(), unitTypeId: text().notNull(), competitor: text().notNull(), description: text().notNull().default(''),
  price: money().notNull(), seenOn: day().notNull(), source: text().notNull(), enteredBy: text().notNull(), via: text().$type<'form' | 'csv'>().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.id), foreignKey({ columns: [t.orgId, t.unitTypeId], foreignColumns: [unitType.orgId, unitType.id] }).onDelete('cascade')]);

export type ReminderStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'sent' | 'failed';
/**
 * One payment reminder (D47-D49): one per lease, past-due episode and day-mark. Waits for a person's approval;
 * re-checked against fresh data right before sending.
 */
export const paymentReminder = pgTable('payment_reminder', {
  id: id(), orgId: org(), leaseId: text().notNull(), tenantId: text().notNull(), siteId: text().notNull(),
  pastDueSince: day().notNull(), dayMark: integer().notNull(), balanceDue: money().notNull(),
  status: text().$type<ReminderStatus>().notNull(), statusReason: text(), templateId: text(), subject: text(), body: text(),
  attempts: integer().notNull().default(0), nextAttemptAt: at(), providerId: text(), lastError: text(),
  decidedBy: text(), decidedAt: at(), sentAt: at(), version: text().notNull(), createdAt: now(),
}, t => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.leaseId, t.pastDueSince, t.dayMark),
  foreignKey({ columns: [t.orgId, t.leaseId], foreignColumns: [lease.orgId, lease.id] }),
  foreignKey({ columns: [t.orgId, t.tenantId], foreignColumns: [tenant.orgId, tenant.id] })]);
