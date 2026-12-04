import { RateLimiter } from '@stowly/ops';

/** One set per server process, kept across hot reloads. */
const g = globalThis as unknown as { __stowlyLimits?: ReturnType<typeof make> };
const make = () => ({
  chat: new RateLimiter(30, 60_000),        // messages per user per minute
  link: new RateLimiter(20, 60_000),        // signed-link uses per client address per minute
  export: new RateLimiter(20, 3_600_000),   // tenant exports per user per hour
  metrics: new RateLimiter(10, 60_000),     // failed metrics logins per client address per minute
  rentCheckEmail: new RateLimiter(3, 3_600_000), // rent-check summary emails per client address per hour
  signUp: new RateLimiter(5, 3_600_000),    // business setups per user per hour
  inbound: new RateLimiter(600, 60_000),     // inbound events per organization per minute
});
export const limits = () => (g.__stowlyLimits ??= make());

/**
 * The client address, from the header named by CLIENT_IP_HEADER (default x-forwarded-for), the same one
 * sign-in rate limits use. Your proxy must set this header itself; clients can fake it otherwise.
 */
export function clientIp(h: Headers): string {
  return h.get(process.env.CLIENT_IP_HEADER ?? 'x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}
