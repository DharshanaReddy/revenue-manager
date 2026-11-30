import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { chat, type RootDb } from '@stowly/db';
import { BUTTON } from './actions.ts';
import { handleMessage, CONFIRM_TTL_MS, type Deps, type Outcome } from './pipeline.ts';

/** Lowercase only: some mail systems lowercase reply addresses. 26 base32 characters is 130 bits. */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function token(): string {
  const b = randomBytes(26);
  return [...b].map(x => B32[x & 31]).join('');
}
const hashOf = (t: string) => createHash('sha256').update(t).digest('hex');
export const LINK_TTL_MS = 7 * 86_400_000;
export const REPLY_TTL_MS = 90 * 86_400_000;

export interface LinkInfo { userId: string; orgId: string; payload: string; purpose: 'command' | 'reply'; expiresAt: Date }

/** A link that acts for one user, once, before it expires. Only the hash is stored. */
export async function createSignedLink(db: RootDb, a: { userId: string; orgId: string; payload: string; purpose?: 'command' | 'reply'; ttlMs?: number; now: Date }): Promise<string> {
  const t = token();
  await db.insert(chat.signedLink).values({ tokenHash: hashOf(t), userId: a.userId, memberOrgId: a.orgId, payload: a.payload, purpose: a.purpose ?? 'command', expiresAt: new Date(a.now.getTime() + (a.ttlMs ?? LINK_TTL_MS)), createdAt: a.now });
  return t;
}
const info = (r: typeof chat.signedLink.$inferSelect): LinkInfo => ({ userId: r.userId, orgId: r.memberOrgId, payload: r.payload, purpose: r.purpose, expiresAt: r.expiresAt });

/** Reads a link without using it. Opening a link only shows a page: email scanners fetch links, so nothing happens until a POST. */
export async function peekSignedLink(db: RootDb, t: string, now: Date, purpose: 'command' | 'reply' = 'command'): Promise<LinkInfo | null> {
  if (!/^[a-z2-7]{26}$/.test(t)) return null;
  const [r] = await db.select().from(chat.signedLink).where(and(eq(chat.signedLink.tokenHash, hashOf(t)), eq(chat.signedLink.purpose, purpose), isNull(chat.signedLink.usedAt), gt(chat.signedLink.expiresAt, now)));
  return r ? info(r) : null;
}
/** Single use: the conditional update means a second click finds nothing. */
export async function useSignedLink(db: RootDb, t: string, now: Date): Promise<LinkInfo | null> {
  if (!/^[a-z2-7]{26}$/.test(t)) return null;
  const [r] = await db.update(chat.signedLink).set({ usedAt: now })
    .where(and(eq(chat.signedLink.tokenHash, hashOf(t)), eq(chat.signedLink.purpose, 'command'), isNull(chat.signedLink.usedAt), gt(chat.signedLink.expiresAt, now))).returning();
  return r ? info(r) : null;
}

export interface LinkResult { outcome: Outcome; links: Record<string, string> }
/**
 * Runs a signed link's command through the same pipeline as a typed message, as the link's user.
 * If the reply asks for a YES, fresh single-use links for YES and NO are returned so the page can offer them.
 */
export async function actOnLink(d: Deps, t: string, channel: 'email' | 'in_app' = 'email'): Promise<LinkResult | null> {
  const l = await useSignedLink(d.db, t, d.now());
  if (!l) return null;
  const outcome = await handleMessage(d, { channel, sender: { kind: 'session', userId: l.userId, orgId: l.orgId }, text: l.payload });
  const links: Record<string, string> = {};
  if (outcome.parts.some(p => p.type === 'card' && p.state === 'open' && p.confirmationId))
    for (const payload of [BUTTON.confirm, BUTTON.cancel]) links[payload] = await createSignedLink(d.db, { userId: l.userId, orgId: l.orgId, payload, ttlMs: CONFIRM_TTL_MS, now: d.now() });
  return { outcome, links };
}
