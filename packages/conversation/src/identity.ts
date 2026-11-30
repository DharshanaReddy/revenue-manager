import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { chat, withOrg, type RootDb } from '@stowly/db';
import { log, requireRole, WorkflowError } from '@stowly/workflows';

const TTL_MS = 10 * 60_000, MAX_ATTEMPTS = 5;
const hash = (code: string, id: string) => createHash('sha256').update(`${id}:${code}`).digest();
export const normalizeAddress = (channel: 'whatsapp' | 'email', a: string) => (channel === 'email' ? a.trim().toLowerCase() : a.replace(/[^\d+]/g, ''));

/** Approvers link their own WhatsApp number or email. Returns the code to send through that channel; it is stored only as a hash. */
export async function startLink(db: RootDb, who: { orgId: string; userId: string; now: Date }, channel: 'whatsapp' | 'email', address: string): Promise<string> {
  await withOrg(db, who.orgId, o => requireRole({ o, actor: { kind: 'user', userId: who.userId }, now: who.now }, 'manager'));
  const c = { o: { orgId: who.orgId }, actor: { kind: 'user' as const, userId: who.userId }, now: who.now };
  const a = normalizeAddress(channel, address);
  if (channel === 'email' ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a) : !/^\+\d{8,15}$/.test(a)) throw new WorkflowError('INVALID', 'That address does not look right');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await db.insert(chat.channelIdentity).values({ channel, address: a, userId: c.actor.userId, memberOrgId: c.o.orgId, createdAt: c.now })
    .onConflictDoUpdate({ target: [chat.channelIdentity.channel, chat.channelIdentity.address, chat.channelIdentity.memberOrgId], set: { userId: c.actor.userId, verifiedAt: null } }).returning();
  await db.update(chat.channelIdentity).set({ codeHash: hash(code, row!.id).toString('hex'), codeExpiresAt: new Date(c.now.getTime() + TTL_MS), attempts: '0' }).where(eq(chat.channelIdentity.id, row!.id));
  await withOrg(db, who.orgId, o => log({ ...c, o }, 'identity.link_started', 'channel_identity', row!.id, undefined, { channel }));
  return code;
}
export async function confirmLink(db: RootDb, a: { channel: 'whatsapp' | 'email'; address: string; orgId: string; userId: string; code: string; now: Date }): Promise<boolean> {
  const [row] = await db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.channel, a.channel), eq(chat.channelIdentity.address, normalizeAddress(a.channel, a.address)), eq(chat.channelIdentity.memberOrgId, a.orgId), eq(chat.channelIdentity.userId, a.userId)));
  if (!row?.codeHash || !row.codeExpiresAt || row.codeExpiresAt < a.now || Number(row.attempts) >= MAX_ATTEMPTS) return false;
  await db.update(chat.channelIdentity).set({ attempts: String(Number(row.attempts) + 1) }).where(eq(chat.channelIdentity.id, row.id));
  if (!/^\d{6}$/.test(a.code) || !timingSafeEqual(hash(a.code, row.id), Buffer.from(row.codeHash, 'hex'))) return false;
  await db.update(chat.channelIdentity).set({ verifiedAt: a.now, codeHash: null, codeExpiresAt: null }).where(eq(chat.channelIdentity.id, row.id));
  return true;
}
