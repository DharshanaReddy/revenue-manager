/**
 * Local development without Postgres: the web server runs the scheduled jobs itself, every minute.
 * With DATABASE_URL set, the separate worker does this instead (npm run worker).
 * RUN_JOBS_IN_WEB=0 turns it off (the end-to-end tests do), =1 forces it on.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const flag = process.env.RUN_JOBS_IN_WEB;
  if (flag === '0' || (process.env.DATABASE_URL && flag !== '1')) return;
  const { startLocalJobs } = await import('./lib/jobs-local.ts');
  await startLocalJobs();
}
