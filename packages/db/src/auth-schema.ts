import { boolean, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { appUser } from './schema.ts';
/** Global identity tables used by Better Auth. The organization-scoped role has no grants here. */
const at = () => timestamp({ withTimezone: true, mode: 'date' });
const userId = () => text().notNull().references(() => appUser.id, { onDelete: 'cascade' });
export const authSession = pgTable('auth_session', { id: text().primaryKey(), userId: userId(), token: text().notNull().unique(), expiresAt: at().notNull(), ipAddress: text(), userAgent: text(), createdAt: at().notNull(), updatedAt: at().notNull() });
export const authAccount = pgTable('auth_account', { id: text().primaryKey(), userId: userId(), accountId: text().notNull(), providerId: text().notNull(), accessToken: text(), refreshToken: text(), idToken: text(), accessTokenExpiresAt: at(), refreshTokenExpiresAt: at(), scope: text(), password: text(), createdAt: at().notNull(), updatedAt: at().notNull() });
export const authVerification = pgTable('auth_verification', { id: text().primaryKey(), identifier: text().notNull(), value: text().notNull(), expiresAt: at().notNull(), createdAt: at().notNull(), updatedAt: at().notNull() });
export const authTwoFactor = pgTable('auth_two_factor', { id: text().primaryKey(), userId: userId(), secret: text().notNull(), backupCodes: text().notNull(), verified: boolean().notNull().default(true), failedVerificationCount: integer().notNull().default(0), lockedUntil: at() });
