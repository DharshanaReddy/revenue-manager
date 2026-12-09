# Stowly runbook

How to run Stowly, what to watch, and what to do when something goes wrong.
Nothing here has been deployed yet: this is the intended setup, tested locally.

## Parts

| Part | Command | Notes |
|---|---|---|
| Web app | `npm run build`, then `next start` in `apps/web` | Sign-in, chat, dashboard, signed links, `/api/metrics` |
| Worker | `npm run worker` | Needs Node 22.12+ and `DATABASE_URL`. Runs a tick every 5 minutes and daily work at 03:15 UTC. Safe to run several: pg-boss lets one tick run at a time |
| Postgres | 15 or newer | Migrations run automatically at web and worker start |
| Docker (optional) | `docker build -t stowly .` | One image: web by default, `npm run worker` for the worker. `docker compose --profile app up --build` runs Postgres, web and worker with settings from `.env`. Not yet tested |

Without `DATABASE_URL` (local development only), data lives in `.data/` and the web server runs the jobs itself every minute. One process at a time can open that folder.

## Settings

| Variable | Required | Meaning |
|---|---|---|
| `AUTH_SECRET` | yes | 32+ random characters. Changing it signs everyone out |
| `APP_URL` | yes | Public address, e.g. `https://app.example.com`. Used for links, tenant offer links, and the origin check on chat |
| `DATABASE_URL` | production | Postgres connection |
| `CLIENT_IP_HEADER` | behind a proxy | Header your proxy **sets** to the client address (default `x-forwarded-for`). If clients can set it themselves, they can dodge rate limits |
| `ANTHROPIC_API_KEY` | no | Without it, exact commands and buttons still work; looser wording gets the help reply |
| `METRICS_TOKEN` | no | Turns on `/api/metrics`; send `Authorization: Bearer <token>` |
| `RUN_JOBS_IN_WEB` | no | `0` off, `1` on. Default: on only without `DATABASE_URL` |

Not connected yet, so these parts wait rather than pretend: tenant notice email (approved notices wait and nothing is applied), owner email and WhatsApp (messages stay in the in-app chat), storage software (rent changes become manual tasks).

## What runs when

Every 5 minutes, for each organization (each step is safe to repeat):
1. Monday from 06:00 in the business's time zone: make the weekly plan (once a week) and queue "new plan ready" plus a reminder at the halfway point.
2. Expire plans past their approval deadline, street-rate suggestions, and retention offers past their closing date (or whose increase stopped).
   Monday from 06:00, also: make the week's new-customer price suggestions (if switched on). Approved ones are applied every pass.
   The first Monday of the month from 08:00: queue the unit-mix message.
3. Send notices that are due (only once a tenant email provider is connected). Then make and send retention offers for notices that went out (needs the email provider, `APP_URL` and `AUTH_SECRET`).
   Collections (if switched on): drop waiting reminders whose balance was paid or changed, suggest the ones due today and queue "payment reminders ready" for owners and managers (once a day). Then send approved ones, each re-checked first (needs the email provider). Reminders waiting more than 3 days expire in step 2.
4. Apply rent changes due today (revalidated again first).
5. Look for alerts: failed rent changes, failed notices, out-of-date data, dropped increases.
6. Monday from 08:00: queue the weekly report.
7. Send owner messages that are due, respecting quiet hours and one non-urgent message a day.

Daily at 03:15 UTC, also: record occupancy per size, record outcomes at 90 and 180 days, calibrate move-out estimates once there is enough data, and queue "proven lift" news.

## Webhooks

- Webhook signing secrets are stored encrypted with a key derived from `AUTH_SECRET`. **Changing `AUTH_SECRET` breaks every saved webhook secret**: owners must re-create connections and the incoming secret. It also invalidates every retention-offer link already emailed to tenants (their links are signed with it).
- Outgoing deliveries only go to https addresses on the public internet, checked when saved and again before every send. Failed deliveries retry for about two days, then show as failed in Settings → Connections with a Retry button.
- Incoming events: `POST /api/events/in/<organization id>`, signed; see docs/events.md. Refusals are logged as `inbound_event.refused` with the reason.

## Monitoring

Logs are JSON lines with IDs, codes and counts only. Personal fields are dropped by the logger whatever code passes in. Search by `event`.

Suggested alerts on `/api/metrics`:

| Metric | Alert when | First step |
|---|---|---|
| `stowly_apply_failed_now` | above 0 for 1 hour | See "A rent change failed" |
| `stowly_notice_failed_now` | rises | See "A notice failed" |
| `stowly_stale_sites_now` | above 0 for a day | The operator needs to upload data; the owner is already alerted |
| `stowly_engine_invariant_total` | any increase | See "A plan failed to run". Never ignore this |
| `stowly_run_failed_total`, `stowly_job_failed_total` (from logs) | any increase | Read the log line's `step` and `errorName` |
| LLM fallback rate: `stowly_llm_fallback_total / (stowly_llm_ok_total + stowly_llm_fallback_total)` | above 20% for 30 minutes (ignore `reason="disabled"`) | Check the provider's status; everything keeps working through exact commands |
| `stowly_owner_messages_failed_now` | above 0 | Check the email or WhatsApp provider |
| `stowly_whatsapp_bad_signature_total` | spikes | Someone is probing the webhook, or the app secret changed |

Counters reset when a process restarts. The worker's counters are in its logs only; the gauges (`*_now`) come from the database and are complete.

## When things go wrong

**Stop everything for one business.** In the app: Settings → Pause everything, or reply STOP in any chat. This holds approved increases and blocks new plans, notices and rent changes until someone resumes. In the database as a last resort: `update organization set paused = true where id = '…'`.

**Switch the product off for one business.** `update organization set feature_enabled = false where id = '…'`. Plans stop; nothing already sent is undone.

**A rent change failed.** The increase is `apply_failed` and the owner has an alert and a task. Check the storage-software connection. The owner can make the change by hand and press "I've done it" in Tasks; a later data upload showing the new rent also marks it applied. Never edit the recommendation's status directly.

**A notice failed or bounced.** The increase will not go ahead without a notice that reached the tenant. The owner fixes the address in their own system and uploads data; the next plan includes the tenant again.

**A plan failed to run.** Read the `run.failed` or `engine.invariant` log line. An invariant error means the engine refused to produce a rent that breaks a limit: the run stops rather than propose it. Find the lease from the error, fix the data or the rule, add a test, then the next tick retries.

**Data is out of date.** Notices and rent changes for that site wait automatically (48-hour freshness rule). The owner uploads fresh data.

**A tenant asks for their data, or to be forgotten.** An owner uses Settings → Tenant data requests: download their data, or erase their details (type ERASE). Erasure removes the name and contact details everywhere we stored them, including chat history; amounts and dates stay under an ID. Both are in the audit log.

**Someone may have stolen a sign-in.** Remove their membership (they lose access at once), then ask them to reset their password and set up two-step sign-in again. Rotating `AUTH_SECRET` signs out everyone.

**Undo an increase.** In chat: "undo 214". Before a notice it is cancelled; after a notice the tenant gets a correction; after it took effect, the old rent is restored (or a restore task is created).

## Security notes

- Every organization table uses forced row-level security; the app connects as a role that sees one organization per transaction. The worker's role can list organization IDs and memberships, nothing else.
- Sign-in: password (12+ characters, verified email) plus a required authenticator code. 5 sign-in tries a minute and 5 code tries per 5 minutes per address.
- App limits: 30 chat messages a minute per user, 20 signed-link uses a minute per address, 20 tenant exports an hour per user. These are kept in memory per instance: with N web instances the real limit is N times higher. Move them to a shared store before running many instances.
- Headers: a Content Security Policy, no framing, no referrer (signed links carry tokens), HSTS in production.
- Signed links: hashed, single use, expiring, tied to one user. Opening one changes nothing; only the button does.
- `npm audit` was clean at the end of Phase 1.

## Known gaps

- Real providers for tenant email, owner email, WhatsApp, SMS, speech-to-text and storage software are not connected.
- Collections: confirm the rules in your launch country or states before switching it on for anyone (debt collection and self-storage rules differ). Reminders only go when the site's data is under 2 days old, so a stale import pauses them.
- SMS opt-out: confirm the provider's own STOP handling and the rules in your launch country before going live; this code unlinks the number and sends nothing back.
- The Dockerfile keeps the whole repository in the image because migrations and prompts are found by walking up from the working directory, so the image is larger than it needs to be.
- Two workers at once on real Postgres has not been tested yet. One web server and one worker on Postgres 17 were run with Docker Desktop.
- Rate limits are per instance (see above).
