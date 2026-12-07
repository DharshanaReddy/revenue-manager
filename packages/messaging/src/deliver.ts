import { and, asc, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import { DateTime } from 'luxon';
import { PROACTIVE, type TemplateKey } from '@stowly/config';
import { chat, listOrgIds, s, withOrg, type OrgDb, type RootDb } from '@stowly/db';
import { refresh, toPlainText, type Part } from '@stowly/conversation';
import type { EmailChannel } from './email.ts';
import { inWindow, type WhatsAppChannel } from './whatsapp.ts';
import type { SmsChannel } from './sms.ts';

type Row = typeof chat.proactiveMessage.$inferSelect;
/** `channel: null` means not chosen yet: WhatsApp if linked, else email. */
export interface Pref { channel: chat.Channel | null; timeZone: string; quietStart: number; quietEnd: number }
export interface DeliverDeps { db: RootDb; now: () => Date; whatsapp?: WhatsAppChannel; email?: EmailChannel; sms?: SmsChannel; log?: (e: string, d: Record<string, unknown>) => void }
export interface DeliverResult { sent: number; deferred: number; cancelled: number; failed: number }

const minutes = (t: DateTime) => t.hour * 60 + t.minute;
export function isQuiet(now: Date, p: Pick<Pref, 'timeZone' | 'quietStart' | 'quietEnd'>): boolean {
  if (p.quietStart === p.quietEnd) return false;
  const m = minutes(DateTime.fromJSDate(now, { zone: p.timeZone }));
  return p.quietStart > p.quietEnd ? m >= p.quietStart || m < p.quietEnd : m >= p.quietStart && m < p.quietEnd;
}
/** The next time quiet hours end, in the owner's own time zone (so daylight-saving changes are handled). */
export function quietEnds(now: Date, p: Pick<Pref, 'timeZone' | 'quietEnd'>): Date {
  const local = DateTime.fromJSDate(now, { zone: p.timeZone });
  let at = local.startOf('day').plus({ minutes: p.quietEnd });
  if (at <= local) at = local.startOf('day').plus({ days: 1 }).plus({ minutes: p.quietEnd });
  return at.toJSDate();
}

/** Stored preference, or a sensible default: WhatsApp if linked, else email, in the first site's time zone. */
export async function preferenceFor(db: RootDb, o: OrgDb, userId: string): Promise<Pref> {
  const [p] = await o.tx.select().from(chat.ownerPreference).where(eq(chat.ownerPreference.userId, userId));
  if (p) return p;
  const [site] = await o.tx.select().from(s.site).orderBy(asc(s.site.externalId)).limit(1);
  return { channel: null, timeZone: site?.timeZone ?? 'UTC', quietStart: PROACTIVE.quietStartMin, quietEnd: PROACTIVE.quietEndMin };
}
async function addresses(db: RootDb, orgId: string, userId: string) {
  const ids = await db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.userId, userId), eq(chat.channelIdentity.memberOrgId, orgId), isNotNull(chat.channelIdentity.verifiedAt)));
  const [u] = await db.select().from(s.appUser).where(eq(s.appUser.id, userId));
  return { whatsapp: ids.find(i => i.channel === 'whatsapp')?.address ?? null, sms: ids.find(i => i.channel === 'sms')?.address ?? null, email: ids.find(i => i.channel === 'email')?.address ?? (u?.emailVerified ? u.email : null) };
}

const SUBJECT: Record<chat.ProactiveKind, string> = { plan_ready: 'A new pricing plan is ready', reminder: 'Your pricing plan is still waiting', weekly_report: 'Your weekly report', alert: 'Something needs a look', win: 'Proven lift is in', street_plan: 'New-customer price suggestions', unit_mix: 'An idea for your unit mix', collections: 'Payment reminders to approve' };

/**
 * Sends what is due, for every organization. Per owner:
 * quiet hours postpone everything; non-urgent messages are limited to one per local day and batched into one;
 * each message is re-read at send time so nothing stale goes out.
 * Claim, send outside the transaction, then record. A claimed row left in 'sending' by a crash is retried
 * after 10 minutes, so it may at worst repeat once, which is preferable to losing an alert.
 */
export async function deliverDue(d: DeliverDeps): Promise<DeliverResult> {
  const res: DeliverResult = { sent: 0, deferred: 0, cancelled: 0, failed: 0 };
  for (const orgId of await listOrgIds(d.db)) {
    const now = d.now();
    const jobs = await withOrg(d.db, orgId, async o => {
      const c = { o, actor: { kind: 'system' as const }, now };
      const due = await o.tx.select().from(chat.proactiveMessage).where(and(inArray(chat.proactiveMessage.status, ['queued', 'sending']), lte(chat.proactiveMessage.dueAt, now))).orderBy(asc(chat.proactiveMessage.createdAt));
      const byUser = new Map<string, Row[]>();
      for (const r of due) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
      const out: { userId: string; pref: Pref; rows: Row[]; parts: Part[]; template: { key: TemplateKey; params: string[] }; wa: boolean; subject: string }[] = [];
      for (const [userId, rows] of byUser) {
        const [member] = await o.tx.select().from(s.membership).where(eq(s.membership.userId, userId));
        if (!member) { await o.tx.update(chat.proactiveMessage).set({ status: 'cancelled' }).where(inArray(chat.proactiveMessage.id, rows.map(r => r.id))); res.cancelled += rows.length; continue; }
        const pref = await preferenceFor(d.db, o, userId);
        if (isQuiet(now, pref)) {
          await o.tx.update(chat.proactiveMessage).set({ dueAt: quietEnds(now, pref) }).where(inArray(chat.proactiveMessage.id, rows.map(r => r.id)));
          res.deferred += rows.length; continue;
        }
        const live: (Row & { fresh: { parts: Part[]; templateParams: string[] } })[] = [];
        for (const r of rows) {
          const f = await refresh(c, r);
          if (f) live.push({ ...r, fresh: f });
          else { await o.tx.update(chat.proactiveMessage).set({ status: 'cancelled' }).where(eq(chat.proactiveMessage.id, r.id)); res.cancelled++; }
        }
        const urgent = live.filter(r => r.urgent);
        let normal = live.filter(r => !r.urgent);
        if (normal.length) {
          const dayStart = DateTime.fromJSDate(now, { zone: pref.timeZone }).startOf('day').toJSDate();
          const today = await o.tx.select().from(chat.proactiveMessage).where(and(eq(chat.proactiveMessage.userId, userId), eq(chat.proactiveMessage.urgent, false), eq(chat.proactiveMessage.status, 'sent'), gte(chat.proactiveMessage.sentAt, dayStart)));
          if (today.length >= PROACTIVE.nonUrgentPerDay) {
            const tomorrow = DateTime.fromJSDate(now, { zone: pref.timeZone }).startOf('day').plus({ days: 1, minutes: pref.quietEnd }).toJSDate();
            await o.tx.update(chat.proactiveMessage).set({ dueAt: tomorrow }).where(inArray(chat.proactiveMessage.id, normal.map(r => r.id)));
            res.deferred += normal.length; normal = [];
          }
        }
        for (const batch of [urgent, normal]) {
          if (!batch.length) continue;
          // Most important first: the plan, then alerts, then the rest.
          const order: chat.ProactiveKind[] = ['plan_ready', 'alert', 'collections', 'street_plan', 'reminder', 'win', 'unit_mix', 'weekly_report'];
          batch.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
          const lead = batch[0]!;
          const parts = batch.flatMap((r, i) => [...(i ? [{ type: 'text' as const, text: '—' }] : []), ...r.fresh.parts]);
          await o.tx.update(chat.proactiveMessage).set({ status: 'sending', attempts: lead.attempts + 1, dueAt: new Date(now.getTime() + 10 * 60_000) }).where(inArray(chat.proactiveMessage.id, batch.map(r => r.id)));
          out.push({ userId, pref, rows: batch, parts, template: { key: lead.kind, params: lead.fresh.templateParams }, wa: await inWindow(o, userId, now), subject: batch.length > 1 ? `${SUBJECT[lead.kind]} (+${batch.length - 1} more)` : SUBJECT[lead.kind] });
        }
      }
      return out;
    });

    for (const j of jobs) {
      const to = await addresses(d.db, orgId, j.userId);
      let channel: chat.Channel = 'in_app', error: string | null = null;
      try {
        const want = j.pref.channel ?? (to.whatsapp ? 'whatsapp' : 'email');
        if (want === 'whatsapp' && to.whatsapp && d.whatsapp) {
          channel = 'whatsapp';
          // Outside the 24-hour window only an approved template may be sent; the full message waits in the thread.
          if (j.wa) await d.whatsapp.sendParts(to.whatsapp, j.parts);
          else await d.whatsapp.sendTemplate(to.whatsapp, j.template.key, j.template.params);
        } else if (want === 'sms' && to.sms && d.sms) {
          channel = 'sms';
          await d.sms.sendParts(to.sms, j.parts);
        } else if (want !== 'in_app' && to.email && d.email) {
          channel = 'email';
          await d.email.send(d, { userId: j.userId, orgId, address: to.email }, j.subject, j.parts);
        }
      } catch (e) { error = e instanceof Error ? e.message : String(e); }
      await withOrg(d.db, orgId, async o => {
        const ids = j.rows.map(r => r.id);
        if (error) {
          const attempts = j.rows[0]!.attempts + 1, give = attempts >= PROACTIVE.maxAttempts;
          await o.tx.update(chat.proactiveMessage).set({ status: give ? 'failed' : 'queued', lastError: error, dueAt: new Date(now.getTime() + 5 * 60_000 * attempts) }).where(inArray(chat.proactiveMessage.id, ids));
          d.log?.('proactive.failed', { orgId, kind: j.template.key, attempts, give });
          if (give) res.failed += ids.length;
          return;
        }
        await o.tx.update(chat.proactiveMessage).set({ status: 'sent', sentAt: now, channel }).where(inArray(chat.proactiveMessage.id, ids));
        // Every channel shares one thread, so the in-app chat shows what was sent elsewhere.
        const [conv] = await o.tx.insert(chat.conversation).values({ orgId, userId: j.userId }).onConflictDoUpdate({ target: [chat.conversation.orgId, chat.conversation.userId], set: { userId: j.userId } }).returning();
        await o.tx.insert(chat.chatMessage).values({ orgId, conversationId: conv!.id, role: 'ai', channel, parts: j.parts, text: toPlainText(j.parts), createdAt: now });
        res.sent += ids.length;
      });
    }
  }
  return res;
}
