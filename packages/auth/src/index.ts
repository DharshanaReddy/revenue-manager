import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { PRODUCT } from '@stowly/config';
import { authTables, s, type RootDb } from '@stowly/db';

export interface AuthMail { to: string; kind: 'verify_email' | 'reset_password'; url: string }
export interface AuthOptions {
  secret: string; baseURL: string; sendMail: (m: AuthMail) => Promise<void>; rateLimit?: boolean;
  /** Header holding the client address, set (not appended to) by your proxy. Clients can fake it otherwise. */
  ipHeader?: string;
}

/**
 * Password sign-in with optional TOTP.
 * Do not add magic links or social sign-in without a second-factor check: the two-factor plugin
 * only intercepts password, username and phone sign-in, so any other method would skip it.
 */
export function createAuth(db: RootDb, o: AuthOptions) {
  if (o.secret.length < 32) throw new Error('The auth secret must be at least 32 characters');
  return betterAuth({
    appName: PRODUCT.name, secret: o.secret, baseURL: o.baseURL, telemetry: { enabled: false },
    database: drizzleAdapter(db as never, {
      provider: 'pg',
      schema: { user: s.appUser, session: authTables.authSession, account: authTables.authAccount, verification: authTables.authVerification, twoFactor: authTables.authTwoFactor },
    }),
    emailAndPassword: {
      enabled: true, requireEmailVerification: true, minPasswordLength: 12, revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => o.sendMail({ to: user.email, kind: 'reset_password', url }),
    },
    emailVerification: { sendOnSignUp: true, sendVerificationEmail: ({ user, url }) => o.sendMail({ to: user.email, kind: 'verify_email', url }) },
    // Per client address. Codes are 6 digits, so guesses must be scarce: 5 per 5 minutes is about 1,400 a day.
    rateLimit: {
      enabled: o.rateLimit ?? true, window: 60, max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 600, max: 5 },
        '/two-factor/verify-totp': { window: 300, max: 5 },
        '/two-factor/verify-backup-code': { window: 300, max: 5 },
        '/two-factor/enable': { window: 300, max: 5 },
        '/request-password-reset': { window: 300, max: 3 },
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: [o.ipHeader ?? 'x-forwarded-for'] } },
    plugins: [twoFactor({ issuer: PRODUCT.name })],
  });
}
