import { startLocalScheduler } from '@stowly/jobs';
import { app } from './server.ts';

const g = globalThis as unknown as { __stowlyJobs?: () => void };

/** Starts the in-process scheduler once per server process (hot reloads keep the first one). */
export async function startLocalJobs(): Promise<void> {
  if (g.__stowlyJobs) return;
  const a = await app();
  const d = a.deps();
  g.__stowlyJobs = startLocalScheduler({ db: a.db, now: () => new Date(), log: a.log.child({ service: 'web-jobs' }), connector: d.connector, mailer: null, llm: process.env.ANTHROPIC_API_KEY ? a.llm : null, master: process.env.AUTH_SECRET, offerLinks: process.env.AUTH_SECRET ? { baseUrl: a.baseUrl, secret: process.env.AUTH_SECRET } : undefined });
  a.log.event('jobs.local_started', {});
}
