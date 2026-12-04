import { z } from 'zod';

/**
 * The event catalogue. The single source for validation and for docs/events.md (npm run docs:events).
 * Payloads carry IDs, unit labels and amounts in minor units. Never tenant names or contact details.
 */
const id = z.string().min(1).max(100);
const day = z.iso.date();
const minor = z.number().int().nonnegative();

export const OUTGOING = {
  'revenue.increase_notice_sent': { version: 1, description: 'A tenant was sent a rent increase notice.', schema: z.strictObject({
    recommendationId: id, siteId: id, unitId: id, unitLabel: z.string(), leaseId: id, tenantId: id.describe('Your tenant ID (from your system)'),
    currentRent: minor, newRent: minor, currency: z.string().length(3), effectiveDate: day, riskBand: z.enum(['low', 'medium', 'high']),
  }) },
  'revenue.tenant_at_risk_after_increase': { version: 1, description: 'A high-risk tenant was sent an increase notice. A good moment for a retention call.', schema: z.strictObject({
    recommendationId: id, siteId: id, unitId: id, unitLabel: z.string(), leaseId: id, tenantId: id, newRent: minor, currency: z.string().length(3), effectiveDate: day, riskScore: z.number().int().min(0).max(100),
  }) },
  'revenue.increase_applied': { version: 1, description: 'A new rent took effect.', schema: z.strictObject({
    recommendationId: id, siteId: id, unitId: id, unitLabel: z.string(), leaseId: id, tenantId: id, oldRent: minor, newRent: minor, currency: z.string().length(3), effectiveDate: day,
  }) },
  'revenue.increase_reverted': { version: 1, description: 'An increase was undone (cancelled, corrected, or the old rent restored).', schema: z.strictObject({
    recommendationId: id, siteId: id, unitId: id, unitLabel: z.string(), leaseId: id, tenantId: id, restoredRent: minor, currency: z.string().length(3),
  }) },
  'revenue.weekly_metrics': { version: 1, description: 'Weekly headline numbers.', schema: z.strictObject({
    period: z.string(), currency: z.string().length(3), earningMonthly: minor, applied: z.number().int(), scheduled: z.number().int(), waiting: z.number().int(),
    liftStatus: z.enum(['not_enough_data', 'inconclusive', 'conclusive']), liftMonthly: z.number().int().nullable(),
  }) },
  'test.ping': { version: 1, description: 'Sent by the "Send test event" button.', schema: z.strictObject({ message: z.string() }) },
} as const;
export type OutgoingType = keyof typeof OUTGOING;
export type OutgoingPayload<T extends OutgoingType> = z.infer<(typeof OUTGOING)[T]['schema']>;
/** What owners can subscribe to (test.ping is sent on request only). */
export const SUBSCRIBABLE = Object.keys(OUTGOING).filter(t => t !== 'test.ping') as OutgoingType[];

const tenantRef = z.strictObject({ tenantId: id.describe("The tenant's ID in your storage software, as in your rent roll"), note: z.string().max(500).optional() });
export const INCOMING = {
  'tenant.became_delinquent': { description: 'The tenant fell behind on payments. Increases not yet noticed are dropped; noticed ones are flagged to the owner.', schema: tenantRef },
  'tenant.move_out_requested': { description: 'The tenant asked to move out. Same handling, and they count as high risk in plans for 90 days.', schema: tenantRef },
  'tenant.complaint_logged': { description: 'The tenant logged a complaint. Same handling as a move-out request.', schema: tenantRef },
  'ads.campaign_changed': { description: 'Stored for demand signals (used from Phase 2).', schema: z.strictObject({ siteId: id.optional(), campaign: z.string().max(200), change: z.string().max(500) }) },
  'sales.enquiry_volume': { description: 'Stored for demand signals (used from Phase 2).', schema: z.strictObject({ siteId: id.optional(), unitType: z.string().max(60).optional(), periodStart: day, periodEnd: day, enquiries: z.number().int().nonnegative() }) },
} as const;
export type IncomingType = keyof typeof INCOMING;

/** The envelope every inbound event must use. `id` is the idempotency key: resending it is harmless. */
export const InboundEnvelope = z.strictObject({
  id: z.string().min(8).max(100), type: z.string().max(60), occurredAt: z.iso.datetime({ offset: true }), data: z.unknown(),
});

export type ParsedInbound = { ok: true; id: string; type: IncomingType; occurredAt: string; data: unknown } | { ok: false; error: string };
/** Validates the envelope and the event's own schema. Unknown types and bad data are refused, never stored. */
export function parseInbound(body: string): ParsedInbound {
  let json: unknown;
  try { json = JSON.parse(body); } catch { return { ok: false, error: 'Body is not JSON' }; }
  const env = InboundEnvelope.safeParse(json);
  if (!env.success) return { ok: false, error: `Bad envelope: ${env.error.issues.map(i => i.path.join('.') || i.message).join(', ')}` };
  const def = INCOMING[env.data.type as IncomingType];
  if (!def) return { ok: false, error: `Unknown event type "${env.data.type}"` };
  const data = def.schema.safeParse(env.data.data);
  if (!data.success) return { ok: false, error: `Bad data: ${data.error.issues.map(i => i.path.join('.') || i.message).join(', ')}` };
  return { ok: true, id: env.data.id, type: env.data.type as IncomingType, occurredAt: env.data.occurredAt, data: data.data };
}
