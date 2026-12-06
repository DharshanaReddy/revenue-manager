import { withOrg } from '@stowly/db';
import { readOfferToken, viewOffer, type Ctx, type OfferView } from '@stowly/workflows';
import { app } from '@/lib/server.ts';

/** Checks the link's signature, then reads the offer inside its own organization only. */
export async function withOffer<T>(token: string, fn: (c: Ctx, offerId: string, view: OfferView) => Promise<T>): Promise<T | null> {
  const secret = process.env.AUTH_SECRET;
  const t = secret ? readOfferToken(secret, token) : null;
  if (!t) return null;
  const { db } = await app();
  return withOrg(db, t.orgId, async o => {
    const c: Ctx = { o, actor: { kind: 'system' }, now: new Date() };
    const v = await viewOffer(c, t.offerId);
    return v ? fn(c, t.offerId, v) : null;
  });
}
