/**
 * Starts a production build of the app on port 3100 with its own fresh database folder,
 * so end-to-end tests never touch your local demo. Scheduled jobs are off so nothing changes mid-test.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const env = {
  ...process.env,
  LOCAL_DB_DIR: join(root, '.data', 'e2e-pglite'),
  DEMO_LOGIN_FILE: join(root, '.data', 'e2e-login.json'),
  APP_URL: 'http://localhost:3100',
  RUN_JOBS_IN_WEB: '0',
  DATABASE_URL: '',
  ANTHROPIC_API_KEY: '',
  AUTH_SECRET: process.env.AUTH_SECRET || 'e2e-only-secret-not-for-real-use-0123456789',
};
rmSync(env.LOCAL_DB_DIR, { recursive: true, force: true });
const run = (cmd: string, args: string[], cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run('npx', ['tsx', 'apps/web/scripts/dev-setup.ts']);
if (!process.env.E2E_SKIP_BUILD) run('npx', ['next', 'build'], join(root, 'apps', 'web'));
const server = spawn('npx', ['next', 'start', '-p', '3100'], { cwd: join(root, 'apps', 'web'), env, stdio: 'inherit', shell: process.platform === 'win32' });
const stop = () => { server.kill(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
