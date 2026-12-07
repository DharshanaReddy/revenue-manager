import { eq, ilike, inArray, or } from 'drizzle-orm';
import { chat, s } from '@stowly/db';
import { log, requireRole, WorkflowError, type Ctx } from './base.ts';

export interface TenantMatch { id: string; externalId: string; name: string; erased: boolean; units: string[] }

/** Owner only. Finds a tenant by the operator's tenant ID, unit number, or part of the name. */
export async function findTenants(c: Ctx, query: string): Promise<TenantMatch[]> {
  await requireRole(c, 'owner');
  const q = query.trim();
  if (q.length < 2) return [];
  const units = await c.o.tx.select({ id: s.unit.id, no: s.unit.externalId }).from(s.unit).where(eq(s.unit.externalId, q));
  const viaUnit = units.length ? await c.o.tx.select({ tenantId: s.lease.tenantId }).from(s.lease).where(inArray(s.lease.unitId, units.map(u => u.id))) : [];
  const esc = q.replace(/[%_\\]/g, m => `\\${m}`);
  const rows = await c.o.tx.select().from(s.tenant).where(or(eq(s.tenant.externalId, q), ilike(s.tenant.name, `%${esc}%`), ...(viaUnit.length ? [inArray(s.tenant.id, viaUnit.map(v => v.tenantId))] : [])));
  const leases = rows.length ? await c.o.tx.select({ l: s.lease, u: s.unit }).from(s.lease).innerJoin(s.unit, eq(s.unit.id, s.lease.unitId)).where(inArray(s.lease.tenantId, rows.map(r => r.id))) : [];
  return rows.slice(0, 20).map(t => ({ id: t.id, externalId: t.externalId, name: t.name, erased: !!t.erasedAt, units: leases.filter(x => x.l.tenantId === t.id).map(x => x.u.externalId) }));
}

/**
 * Owner only. Everything this product holds about one tenant, as plain data.
 * The export itself is recorded in the audit log (IDs only).
 */
export async function exportTenant(c: Ctx, tenantId: string) {
  await requireRole(c, 'owner');
  const { tx } = c.o;
  const [tenant] = await tx.select().from(s.tenant).where(eq(s.tenant.id, tenantId));
  if (!tenant) throw new WorkflowError('NOT_FOUND', 'Tenant not found');
  const leases = await tx.select().from(s.lease).where(eq(s.lease.tenantId, tenantId));
  const ids = leases.map(l => l.id);
  const units = ids.length ? await tx.select().from(s.unit).where(inArray(s.unit.id, leases.map(l => l.unitId))) : [];
  const any = <T>(xs: T[]) => (ids.length ? xs : []);
  const [history, recs, notices, outcomes, holdout, offers, reminders] = await Promise.all([
    ids.length ? tx.select().from(s.rateHistory).where(inArray(s.rateHistory.leaseId, ids)) : [],
    tx.select().from(s.recommendation).where(eq(s.recommendation.tenantId, tenantId)),
    tx.select().from(s.notice).where(eq(s.notice.tenantId, tenantId)),
    ids.length ? tx.select().from(s.outcome).where(inArray(s.outcome.leaseId, ids)) : [],
    tx.select().from(s.holdoutAssignment).where(eq(s.holdoutAssignment.tenantId, tenantId)),
    tx.select().from(s.retentionOffer).where(eq(s.retentionOffer.tenantId, tenantId)),
    tx.select().from(s.paymentReminder).where(eq(s.paymentReminder.tenantId, tenantId)),
  ]);
  await log(c, 'tenant.exported', 'tenant', tenantId);
  return {
    exportedAt: c.now.toISOString(),
    tenant: { id: tenant.id, yourTenantId: tenant.externalId, name: tenant.name, email: tenant.email, postalAddress: tenant.postalAddress, erasedAt: tenant.erasedAt },
    leases: leases.map(l => ({ id: l.id, yourLeaseId: l.externalId, unit: units.find(u => u.id === l.unitId)?.externalId ?? null, moveInDate: l.moveInDate, moveOutDate: l.moveOutDate, currentRent: l.currentRent, billingDay: l.billingDay, status: l.status, onPromo: l.onPromo, delinquent: l.delinquent, latePaymentLast6m: l.latePaymentLast6m, balanceDue: l.balanceDue, pastDueSince: l.pastDueSince })),
    rentHistory: any(history).map(h => ({ leaseId: h.leaseId, oldRent: h.oldRent, newRent: h.newRent, effectiveDate: h.effectiveDate, source: h.source })),
    increases: recs.map(r => ({ id: r.id, leaseId: r.leaseId, createdForPlan: r.runId, currentRent: r.currentRent, proposedRent: r.proposedRent, status: r.status, reason: r.statusReason, explanation: r.explanation, riskBand: r.riskBand, effectiveDate: r.effectiveDate, decidedAt: r.decidedAt, appliedAt: r.appliedAt })),
    notices: notices.map(n => ({ id: n.id, kind: n.kind, channel: n.channel, status: n.status, subject: n.subject, body: n.body, sentAt: n.sentAt })),
    measurement: holdout.map(h => ({ plan: h.runId, leaseId: h.leaseId, group: h.group === 'control' ? 'held back' : 'eligible for increase', from: h.startsOn, to: h.endsOn })),
    offers: offers.map(o => ({ id: o.id, increase: o.recommendationId, group: o.group, options: o.options, chosen: o.chosen, status: o.status, closesOn: o.closesOn, sentAt: o.sentAt, acceptedAt: o.acceptedAt })),
    paymentReminders: reminders.map(r => ({ id: r.id, pastDueSince: r.pastDueSince, dayMark: r.dayMark, balanceDue: r.balanceDue, status: r.status, subject: r.subject, body: r.body, sentAt: r.sentAt })),
    outcomes: any(outcomes).map(o => ({ leaseId: o.leaseId, afterDays: o.checkpoint, stillTenant: o.stillTenant, rentBilled: o.rentBilled, movedOutDate: o.movedOutDate })),
    notes: 'Amounts are in minor units (for example pence or cents). Rent history and leases come from your own system and are kept for the measurement unless you remove them there.',
  };
}

/**
 * Owner only. Removes the tenant's name and contact details everywhere this product stored them:
 * the tenant record, notice texts, and any mention of the name in the owner's chat history.
 * Amounts and dates stay, keyed by ID, so results and the audit trail still add up.
 * Later imports keep the record erased.
 */
export async function eraseTenant(c: Ctx, tenantId: string): Promise<{ chatMessagesScrubbed: number }> {
  await requireRole(c, 'owner');
  const [before] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, tenantId));
  if (!before) throw new WorkflowError('NOT_FOUND', 'Tenant not found');
  await c.o.tx.update(s.tenant).set({ name: 'Erased tenant', email: null, postalAddress: null, erasedAt: c.now }).where(eq(s.tenant.id, tenantId));
  await c.o.tx.update(s.notice).set({ subject: '[erased]', body: '[erased]' }).where(eq(s.notice.tenantId, tenantId));
  let scrubbed = 0;
  const secrets = [before.erasedAt ? null : before.name, before.email].filter((x): x is string => !!x && x.trim().length >= 3);
  for (const secret of secrets) {
    const esc = secret.replace(/[%_\\]/g, m => `\\${m}`);
    const re = new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    for (const m of await c.o.tx.select().from(chat.chatMessage).where(ilike(chat.chatMessage.text, `%${esc}%`))) {
      await c.o.tx.update(chat.chatMessage).set({ text: m.text.replace(re, '[erased]'), parts: JSON.parse(JSON.stringify(m.parts).replace(re, '[erased]')) }).where(eq(chat.chatMessage.id, m.id));
      scrubbed++;
    }
  }
  await log(c, 'tenant.erased', 'tenant', tenantId, undefined, { chatMessagesScrubbed: scrubbed });
  return { chatMessagesScrubbed: scrubbed };
}
