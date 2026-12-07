import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { PRODUCT } from '@stowly/config';
import { CURRENCIES, isTimeZone, localDate, SettingsSchema, type Currency, type Settings } from '@stowly/core';
import { audit, s, withOrg, type RootDb, type Role } from '@stowly/db';
import type { LeaseRow, RateRow, UnitRow, UnitTypeRow } from '@stowly/connectors';
import { actorId, log, requireRole, WorkflowError, type Ctx } from './base.ts';
import { markApplied } from './apply.ts';

export async function createOrganization(db: RootDb, a: { name: string; currency: Currency; locale: string; ownerUserId: string; aiName?: string }): Promise<string> {
  if (!a.name.trim()) throw new WorkflowError('INVALID', 'A business name is required');
  if (!CURRENCIES.includes(a.currency)) throw new WorkflowError('INVALID', 'Unsupported currency');
  try { new Intl.NumberFormat(a.locale); } catch { throw new WorkflowError('INVALID', 'Unsupported locale'); }
  const [org] = await db.insert(s.organization).values({ name: a.name, currency: a.currency, locale: a.locale, aiName: a.aiName ?? PRODUCT.aiName }).returning();
  await withOrg(db, org!.id, async o => {
    await o.tx.insert(s.membership).values({ orgId: o.orgId, userId: a.ownerUserId, role: 'owner' });
    await o.tx.insert(s.revenueSettings).values({ orgId: o.orgId, values: {} });
    await audit(o, { actor: a.ownerUserId, action: 'organization.created', entity: 'organization', entityId: o.orgId });
  });
  return org!.id;
}
export async function addMember(c: Ctx, userId: string, role: Role): Promise<void> {
  await requireRole(c, 'owner');
  const before = await c.o.tx.select().from(s.membership);
  const mine = before.find(m => m.userId === userId);
  if (mine?.role === 'owner' && role !== 'owner' && before.filter(m => m.role === 'owner').length === 1) throw new WorkflowError('INVALID', 'An organization needs at least one owner');
  await c.o.tx.insert(s.membership).values({ orgId: c.o.orgId, userId, role }).onConflictDoUpdate({ target: [s.membership.orgId, s.membership.userId], set: { role } });
  await log(c, 'membership.set', 'user', userId, { role: mine?.role }, { role });
}

export async function createSite(c: Ctx, a: { externalId: string; name: string; address: string; timeZone: string; jurisdiction: string; contact: string; requiresMail?: boolean }): Promise<string> {
  await requireRole(c, 'owner');
  if (!isTimeZone(a.timeZone)) throw new WorkflowError('INVALID', 'Unknown time zone');
  for (const k of ['externalId', 'name', 'jurisdiction', 'contact'] as const) if (!a[k].trim()) throw new WorkflowError('INVALID', `${k} is required`);
  const [r] = await c.o.tx.insert(s.site).values({ ...a, orgId: c.o.orgId }).returning();
  await log(c, 'site.created', 'site', r!.id);
  return r!.id;
}
/** The owner confirms the period and acknowledges that checking local law is their responsibility. */
export async function confirmNoticePeriod(c: Ctx, siteId: string, noticeDays: number, acknowledged: boolean): Promise<void> {
  await requireRole(c, 'owner');
  if (!acknowledged) throw new WorkflowError('INVALID', 'Please confirm you have checked the notice rules that apply at this site');
  if (!Number.isInteger(noticeDays) || noticeDays < 1 || noticeDays > 365) throw new WorkflowError('INVALID', 'Notice period must be 1 to 365 days');
  const [r] = await c.o.tx.update(s.site).set({ noticeDays, noticeConfirmedBy: actorId(c.actor), noticeConfirmedAt: c.now }).where(eq(s.site.id, siteId)).returning();
  if (!r) throw new WorkflowError('NOT_FOUND', 'Site not found');
  await log(c, 'site.notice_confirmed', 'site', siteId, undefined, { noticeDays });
}
export async function saveTemplate(c: Ctx, a: { jurisdiction: string; kind: 'increase' | 'correction' | 'reminder'; subject: string; greeting: string; closing: string; requiredWording: string }): Promise<number> {
  await requireRole(c, 'owner');
  if (!a.subject.trim()) throw new WorkflowError('INVALID', 'A subject is required');
  const [last] = await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, a.jurisdiction), eq(s.noticeTemplate.kind, a.kind))).orderBy(desc(s.noticeTemplate.version)).limit(1);
  const version = (last?.version ?? 0) + 1;
  await c.o.tx.insert(s.noticeTemplate).values({ ...a, orgId: c.o.orgId, version });
  await log(c, 'template.saved', 'notice_template', `${a.jurisdiction}/${a.kind}`, { version: last?.version }, { version });
  return version;
}

export async function loadSettings(c: Ctx): Promise<{ org: Settings; forSite: (siteId: string) => Settings }> {
  const rows = await c.o.tx.select().from(s.revenueSettings);
  const base = rows.find(r => r.siteId === null)?.values ?? {};
  const sites = new Map(rows.filter(r => r.siteId).map(r => [r.siteId!, SettingsSchema.parse({ ...base, ...r.values })]));
  const org = SettingsSchema.parse(base);
  return { org, forSite: id => sites.get(id) ?? org };
}
const ORG_ONLY = ['enabled', 'mode', 'holdout_pct', 'approval_expiry_days', 'run_schedule', 'notice_days', 'notice_style_mode', 'market_line', 'collections_enabled', 'collections_days'] as const;

export async function updateSettings(c: Ctx, patch: Partial<Settings>, siteId: string | null = null): Promise<Settings> {
  await requireRole(c, 'owner');
  if ('mode' in patch) throw new WorkflowError('INVALID', 'Use changeMode');
  if ('notice_days' in patch) throw new WorkflowError('INVALID', 'Notice periods are confirmed per site');
  if (siteId && ORG_ONLY.some(k => k in patch)) throw new WorkflowError('INVALID', 'That setting applies to the whole organization');
  return writeSettings(c, patch, siteId);
}
async function writeSettings(c: Ctx, patch: Partial<Settings>, siteId: string | null): Promise<Settings> {
  const where = siteId ? eq(s.revenueSettings.siteId, siteId) : isNull(s.revenueSettings.siteId);
  const [cur] = await c.o.tx.select().from(s.revenueSettings).where(where);
  const [base] = await c.o.tx.select().from(s.revenueSettings).where(isNull(s.revenueSettings.siteId));
  const values = { ...cur?.values, ...patch };
  const parsed = SettingsSchema.safeParse(siteId ? { ...base?.values, ...values } : values);
  if (!parsed.success) throw new WorkflowError('INVALID', parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
  await c.o.tx.insert(s.revenueSettings).values({ orgId: c.o.orgId, siteId, values, updatedAt: c.now })
    .onConflictDoUpdate({ target: [s.revenueSettings.orgId, s.revenueSettings.siteId], set: { values, updatedAt: c.now } });
  await log(c, 'settings.updated', 'settings', siteId ?? 'organization', cur?.values, values);
  return parsed.data;
}
/** What still blocks leaving shadow mode (D25). Empty when ready. */
export async function setupProblems(c: Ctx): Promise<string[]> {
  const sites = await c.o.tx.select().from(s.site), templates = await c.o.tx.select().from(s.noticeTemplate);
  const problems = sites.flatMap(x => [
    ...(x.noticeConfirmedAt ? [] : [`${x.name}: confirm the notice period`]),
    ...(['increase', 'correction'] as const).filter(k => !templates.some(t => t.jurisdiction === x.jurisdiction && t.kind === k)).map(k => `${x.name}: add ${k} notice wording`),
  ]);
  if (!sites.length) problems.push('Add a site');
  return problems;
}
/** D25: leaving shadow needs complete setup; auto mode also needs the typed phrase. */
export async function changeMode(c: Ctx, mode: Settings['mode'], typedConfirmation?: string): Promise<void> {
  await requireRole(c, 'owner');
  if (c.actor.kind === 'system') throw new WorkflowError('FORBIDDEN', 'Only an owner can change the mode');
  if (mode !== 'shadow') {
    const problems = await setupProblems(c);
    if (problems.length) throw new WorkflowError('NOT_READY', problems.join('; '), problems);
  }
  if (mode === 'auto_within_guardrails' && typedConfirmation !== 'ENABLE AUTO') throw new WorkflowError('INVALID', 'Type ENABLE AUTO to confirm');
  await writeSettings(c, { mode }, null);
}

export interface ImportData { types?: UnitTypeRow[]; units?: UnitRow[]; leases?: LeaseRow[]; history?: RateRow[]; dataAsOf: Date }
/** All-or-nothing upsert. A lease missing from a full lease file is flagged, never assumed to have moved out (D22). */
export async function importData(c: Ctx, d: ImportData): Promise<{ missingLeases: string[] }> {
  await requireRole(c, 'manager');
  if (d.dataAsOf.getTime() > c.now.getTime()) throw new WorkflowError('INVALID', 'The data date is in the future');
  const { tx, orgId } = c.o;
  const sites = new Map((await tx.select().from(s.site)).map(x => [x.externalId, x]));
  const bad = new Set<string>();
  for (const r of [...(d.types ?? []), ...(d.units ?? []), ...(d.leases ?? []), ...(d.history ?? [])]) if (!sites.has(r.siteId)) bad.add(`Unknown site "${r.siteId}"`);
  const fail = () => { if (bad.size) throw new WorkflowError('INVALID', [...bad].slice(0, 20).join('; '), [...bad]); };
  fail();
  for (const x of new Set((d.leases ?? []).map(r => r.siteId))) {
    const prev = sites.get(x)!.dataAsOf;
    if (prev && prev > d.dataAsOf) throw new WorkflowError('INVALID', `Site "${x}" already has newer data`);
  }
  // Street rates changed in the operator's own system are recorded, so comparisons know about them.
  const oldTypes = new Map((await tx.select().from(s.unitType)).map(t => [`${t.siteId}|${t.label}`, t]));
  for (const t of d.types ?? []) {
    const prev = oldTypes.get(`${sites.get(t.siteId)!.id}|${t.label}`);
    if (prev && t.streetRate !== null && prev.streetRate !== t.streetRate) await tx.insert(s.streetRateChange).values({ orgId, unitTypeId: prev.id, oldRate: prev.streetRate, newRate: t.streetRate, on: localDate(d.dataAsOf, sites.get(t.siteId)!.timeZone), source: 'imported' });
  }
  for (const t of d.types ?? []) await tx.insert(s.unitType).values({ orgId, siteId: sites.get(t.siteId)!.id, label: t.label, streetRate: t.streetRate, area: t.area })
    .onConflictDoUpdate({ target: [s.unitType.orgId, s.unitType.siteId, s.unitType.label], set: { streetRate: t.streetRate, area: t.area } });
  const key = (...p: string[]) => JSON.stringify(p);
  const types = new Map((await tx.select().from(s.unitType)).map(t => [key(t.siteId, t.label), t.id]));
  for (const u of d.units ?? []) {
    const siteId = sites.get(u.siteId)!.id, unitTypeId = types.get(key(siteId, u.unitType));
    if (!unitTypeId) { bad.add(`Unknown unit type "${u.unitType}"`); continue; }
    const since = localDate(d.dataAsOf, sites.get(u.siteId)!.timeZone);
    await tx.insert(s.unit).values({ orgId, siteId, unitTypeId, externalId: u.unitId, label: u.label, status: u.status })
      .onConflictDoUpdate({ target: [s.unit.orgId, s.unit.siteId, s.unit.externalId], set: { unitTypeId, label: u.label, status: u.status, statusSince: sql`case when ${s.unit.status} <> ${u.status} then ${since}::date else ${s.unit.statusSince} end` } });
  }
  const units = new Map((await tx.select().from(s.unit)).map(u => [key(u.siteId, u.externalId), u.id]));
  const tenants = new Map<string, string>();
  for (const l of d.leases ?? []) {
    const siteId = sites.get(l.siteId)!.id, unitId = units.get(key(siteId, l.unitId));
    if (!unitId) { bad.add(`Lease ${l.leaseId}: unknown unit "${l.unitId}"`); continue; }
    if (!tenants.has(l.tenantId)) {
      const t = { name: l.tenantName, email: l.email, postalAddress: l.postalAddress };
      const [row] = await tx.insert(s.tenant).values({ orgId, externalId: l.tenantId, ...t }).onConflictDoUpdate({ target: [s.tenant.orgId, s.tenant.externalId], set: t, setWhere: isNull(s.tenant.erasedAt) }).returning();
      tenants.set(l.tenantId, row?.id ?? (await tx.select().from(s.tenant).where(eq(s.tenant.externalId, l.tenantId)))[0]!.id);
    }
    const v = { unitId, tenantId: tenants.get(l.tenantId)!, moveInDate: l.moveInDate, moveOutDate: l.moveOutDate, currentRent: l.currentRent, billingDay: l.billingDay, status: l.status, onPromo: l.onPromo, promoEndDate: l.promoEndDate, delinquent: l.delinquent, latePaymentLast6m: l.latePaymentLast6m, balanceDue: l.balanceDue ?? null, pastDueSince: l.pastDueSince ?? null };
    await tx.insert(s.lease).values({ orgId, siteId, externalId: l.leaseId, ...v }).onConflictDoUpdate({ target: [s.lease.orgId, s.lease.siteId, s.lease.externalId], set: v });
  }
  const missingLeases: string[] = [];
  const all = await tx.select().from(s.lease);
  const inFile = new Set((d.leases ?? []).map(l => key(sites.get(l.siteId)!.id, l.leaseId)));
  const covered = new Set((d.leases ?? []).map(l => sites.get(l.siteId)!.id));
  for (const l of all) if (l.status === 'active' && covered.has(l.siteId) && !inFile.has(key(l.siteId, l.externalId))) {
    await tx.update(s.lease).set({ status: 'missing_from_import' }).where(eq(s.lease.id, l.id));
    await log(c, 'lease.missing_from_import', 'lease', l.id);
    missingLeases.push(l.id);
  }
  const leases = new Map(all.map(l => [key(l.siteId, l.externalId), l.id]));
  for (const h of d.history ?? []) {
    const leaseId = leases.get(key(sites.get(h.siteId)!.id, h.leaseId));
    if (!leaseId) { bad.add(`Rate history: unknown lease "${h.leaseId}"`); continue; }
    await tx.insert(s.rateHistory).values({ orgId, leaseId, oldRent: h.oldRent, newRent: h.newRent, effectiveDate: h.effectiveDate, source: 'imported' }).onConflictDoNothing();
  }
  fail(); // throwing rolls the whole import back
  // Only a lease file makes a site fresh: rents and move-outs are what notices depend on.
  for (const id of covered) await tx.update(s.site).set({ dataAsOf: d.dataAsOf }).where(eq(s.site.id, id));
  await tx.insert(s.importBatch).values({ orgId, kind: 'import', rows: (d.units?.length ?? 0) + (d.leases?.length ?? 0) + (d.history?.length ?? 0), dataAsOf: d.dataAsOf, by: actorId(c.actor), at: c.now });
  await log(c, 'import.completed', 'import', orgId, undefined, { units: d.units?.length ?? 0, leases: d.leases?.length ?? 0, missing: missingLeases.length });
  await reconcileManualApplies(c);
  await recordOccupancy(c, d.dataAsOf);
  return { missingLeases };
}
/** D23: an import showing the new rent is proof that a manual change was made. */
async function reconcileManualApplies(c: Ctx): Promise<void> {
  const rows = await c.o.tx.select({ rec: s.recommendation }).from(s.recommendation).innerJoin(s.lease, eq(s.lease.id, s.recommendation.leaseId))
    .where(and(eq(s.recommendation.status, 'awaiting_manual_apply'), sql`${s.lease.currentRent} = ${s.recommendation.proposedRent}`));
  for (const { rec } of rows) await markApplied(c, rec);
}

/** D41: occupied and rentable units per unit type, today in each site's time zone. Idempotent per day. */
export async function recordOccupancy(c: Ctx, at: Date = c.now): Promise<number> {
  const { tx, orgId } = c.o;
  const sites = new Map((await tx.select().from(s.site)).map(x => [x.id, x]));
  const counts = new Map<string, { siteId: string; o: number; r: number }>();
  for (const u of await tx.select().from(s.unit)) {
    if (u.status === 'out_of_service') continue;
    const x = counts.get(u.unitTypeId) ?? { siteId: u.siteId, o: 0, r: 0 };
    x.r++; if (u.status === 'occupied') x.o++;
    counts.set(u.unitTypeId, x);
  }
  for (const [unitTypeId, x] of counts) {
    const day = localDate(at, sites.get(x.siteId)!.timeZone);
    await tx.insert(s.occupancySnapshot).values({ orgId, siteId: x.siteId, unitTypeId, day, occupied: x.o, rentable: x.r })
      .onConflictDoUpdate({ target: [s.occupancySnapshot.orgId, s.occupancySnapshot.unitTypeId, s.occupancySnapshot.day], set: { occupied: x.o, rentable: x.r } });
  }
  return counts.size;
}

