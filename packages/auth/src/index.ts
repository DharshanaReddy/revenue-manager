import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { PRODUCT } from '@stowly/config';
import { authTables, s, type RootDb } from '@stowly/db';

export interface AuthMail { to: string; kind: 'verify_email' | 'reset_password'; url: string }
export interface AuthOptions { secret: string; baseURL: string; sendMail: (m: AuthMail) => Promise<void>; rateLimit?: boolean }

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
    rateLimit: { enabled: o.rateLimit ?? true, window: 60, max: 100 },
    plugins: [twoFactor({ issuer: PRODUCT.name })],
  });
}
