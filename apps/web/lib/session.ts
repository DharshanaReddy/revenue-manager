import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { membershipsOf, withOrg, type Role } from '@stowly/db';
import { getOrg, isWorkflowError, type Ctx } from '@stowly/workflows';
import { app } from './server.ts';

export interface Viewer { userId: string; email: string; name: string | null; twoFactor: boolean; memberships: { orgId: string; role: Role }[] }
export interface Member { userId: string; email: string; name: string | null; orgId: string; role: Role }

export async function viewer(): Promise<Viewer | null> {
  const { auth, db } = await app();
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) return null;
  return { userId: s.user.id, email: s.user.email, name: s.user.name ?? null, twoFactor: !!s.user.twoFactorEnabled, memberships: chosenFirst(await membershipsOf(db, s.user.id), (await cookies()).get(ORG_COOKIE)?.value) };
}

/** Which of the person's own businesses is open. Only a business they belong to can be chosen; anything else is ignored. */
export const ORG_COOKIE = 'stowly_org';
function chosenFirst<T extends { orgId: string }>(list: T[], chosen: string | undefined): T[] {
  const i = chosen ? list.findIndex(m => m.orgId === chosen) : -1;
  return i > 0 ? [list[i]!, ...list.slice(0, i), ...list.slice(i + 1)] : list;
}
export async function chooseOrg(orgId: string): Promise<void> {
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 365 * 86_400 });
}

/** Every product page goes through this: signed in, second factor set up, and a member of an organization. */
export async function requireMember(): Promise<Member> {
  const v = await viewer();
  if (!v) redirect('/sign-in');
  if (!v.twoFactor) redirect('/setup-2fa');
  const m = v.memberships[0];
  if (!m) redirect('/welcome');
  return { userId: v.userId, email: v.email, name: v.name, orgId: m.orgId, role: m.role };
}

/** Runs workflow code as the signed-in user, inside their organization only. */
export async function asMember<T>(fn: (c: Ctx, m: Member) => Promise<T>): Promise<T> {
  const m = await requireMember();
  const { db } = await app();
  return withOrg(db, m.orgId, o => fn({ o, actor: { kind: 'user', userId: m.userId }, now: new Date() }, m));
}

export const orgOf = (c: Ctx) => getOrg(c);

/** Turns a workflow refusal into a sentence for the page. Anything unexpected is rethrown. */
export function message(e: unknown): string {
  if (isWorkflowError(e)) return e.code === 'FORBIDDEN' ? "Your role can't do that. Ask an owner." : e.message;
  throw e;
}
