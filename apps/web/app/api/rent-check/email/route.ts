import { z } from 'zod';
import { CURRENCIES, formatMoney, localeFor } from '@stowly/core';
import { app } from '@/lib/server.ts';
import { clientIp, limits } from '@/lib/limits.ts';

const minor = z.number().int().min(0).max(1e12);
/** Only these summary numbers are accepted: there is no field for file contents. */
const Body = z.strictObject({
  email: z.email().max(200),
  summary: z.strictObject({ currency: z.enum(CURRENCIES), addMonthly: minor, addYearly: minor, gapMonthly: minor, belowMarket: z.number().int().min(0).max(1e6), occupied: z.number().int().min(0).max(1e6), priced: z.number().int().min(0).max(1e6), maxIncreasePct: z.number().min(0).max(50) }),
});

/** Public. Sends the rent-check headline to the address given, with the visitor's consent. The address is not stored. */
export async function POST(req: Request) {
  const a = await app();
  if (req.headers.get('origin') !== new URL(a.baseUrl).origin) return Response.json({ error: 'Not allowed.' }, { status: 403 });
  if (!limits().rentCheckEmail.take(clientIp(req.headers))) return Response.json({ error: 'Too many requests. Try again later.' }, { status: 429 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: 'Check the email address.' }, { status: 400 });
  const s = p.data.summary, m = (n: number) => formatMoney(n, s.currency, localeFor(s.currency));
  const text = `Your rent check: about ${m(s.addMonthly)}/month (${m(s.addYearly)}/year) you could add within a ${s.maxIncreasePct}% cap. ${s.belowMarket} of ${s.occupied} tenants pay less than your street rate; ${s.priced} would get an increase with balanced limits. Total gap to your street rates: ${m(s.gapMonthly)}/month. This is an estimate and does not account for move-outs.`;
  // No email provider is connected yet. In development the message is logged (without the address); in production we say so.
  if (process.env.NODE_ENV === 'production') return Response.json({ error: "Email isn't available yet. Download the PDF instead." }, { status: 503 });
  a.log.event('rentcheck.email_dev', { chars: text.length });
  console.info(`[dev] rent check summary email:\n${text}`);
  return Response.json({ ok: true });
}
