# Stowly

AI Revenue Manager for self-storage operators. See [PLAN.md](PLAN.md) for approved decisions.

**Status: Phase 1 complete (steps 1-15), waiting at the Phase 1 checkpoint. See [RUNBOOK.md](RUNBOOK.md) for running and operating it.**

## Run

    npm install
    npm run check   # types, lint, unit and integration tests
    npm run e2e     # builds the app and drives it in Chromium (first run: npx playwright install chromium)

Works on Node 20.19+; Node 24 recommended. Tests use PGlite (in-process Postgres), so Docker is optional.

### The web app, locally

1. Copy `.env.example` to `.env` and set `AUTH_SECRET` (the file explains how).
2. `npm run dev:setup` creates a fictional operator with 3 sites and a demo sign-in, and prints the email and password.
3. `npm run dev`, then open http://localhost:3000.
4. Every account needs two-step sign-in. For the demo, `npm run dev:code` prints the current 6-digit code (or add the printed key to an authenticator app).

Without `DATABASE_URL`, data lives in `.data/` and only one process can open it, so stop `npm run dev` before running `dev:setup` again. With Docker running, `docker compose up -d` and set `DATABASE_URL` to use Postgres instead. No email or WhatsApp provider is connected: sign-up confirmation links and linking codes are printed in the server log in development.

Pages: Chat (streamed replies with live progress), Approvals (summary, filters, approve, edit or skip each line, bulk actions, what-if), Report (weekly), History, Tasks (rent changes to make by hand), Results (proven lift), Settings (mode, pause, limits, contact preferences, linking WhatsApp, tenant data requests, sites). Email buttons open signed links at `/l/<token>`.

## Packages

| Package | Purpose |
|---|---|
| `core` | Money, dates, settings, pricing engine, forecast, experiments. Browser-safe, no I/O |
| `db` | Schema, migrations, row-level security, `withOrg` |
| `connectors` | CSV, mock, documented stubs |
| `workflows` | Setup, import, runs, approvals, notices, apply, revert, outcomes |
| `auth` | Password sign-in with TOTP |
| `employees` | Minimal AI-employee definitions (Revenue Manager active, others coming soon) |
| `assistant` | Claude client, versioned prompts, number-checked explanations, redaction |
| `conversation` | Commands, closed action schema, reference resolver, confirmations, answers, identity links, signed links, proactive message queue |
| `messaging` | WhatsApp and email channels against fakes, delivery with quiet hours and limits. See its README for real-provider setup |
| `chat-ui` | ChatHeader, ActivityChip, MessageBubble, ApprovalCard, ResultChip: shared by the app and, later, the website demo |
| `ops` | JSON logs that keep IDs only (personal fields are dropped whatever is passed), counters, Prometheus output |
| `jobs` | The scheduled work: weekly plans, notices, rent changes, alerts, reports, owner messages |
| `apps/worker` | Runs the jobs on pg-boss in production (Node 22.12+) |
| `apps/web` | Next.js app: sign-in, chat, approvals, history, tasks, results, settings, signed links |

## Chat

Message -> exact-command parser (no LLM) or Claude with a closed schema -> references resolved in code -> confirmation built from real data -> YES from the same person within 30 minutes -> the same workflow functions the dashboard uses. Answers are written by code from read-only queries; the LLM only picks the topic. Tenant names, emails and phone numbers are replaced before any text reaches the LLM.

    npm run eval:intents          # free: scores the exact-command parser (34/34 required)
    npm run eval:intents -- --live  # calls Claude for the other 24 messages; costs money

The LLM runs on claude-opus-5-5 at low effort with Anthropic's automatic refusal fallback (beta). Set ANTHROPIC_API_KEY to use it; without it everything still works through exact commands and templates.

## Weekly report, privacy and monitoring

- **Weekly report** (`/report`, and a short message once a week): applied, scheduled and waiting increases; what applied increases earn now; this week's dropped, failed and undone items; proven lift or "not enough data yet"; forecast against actual for the increases that were applied; next steps.
- **Tenant data requests** (Settings, owners only): find a tenant by unit, ID or name, download everything held about them as JSON, or erase their details. Erasing also removes their name and email from chat history; amounts stay under an ID. Exports and erasures are audited.
- **Monitoring:** set `METRICS_TOKEN` to turn on `/api/metrics` (Prometheus). Counters: LLM successes and fallbacks (the fallback rate), apply and notice failures, refused senders, bad webhook signatures, failed owner messages. Gauges across all organizations: failed rent changes, failed notices, stale sites, items waiting, open tasks. No organization or tenant details appear in metrics or logs.

## Guardrails enforced in code

- Rents come only from `priceLease`; owner edits use the same caps.
- Every organization table has forced row-level security, and composite keys block cross-organization references.
- Status changes go through one table; one live increase per lease is a database constraint.
- No apply without a successful notice, 48-hour-fresh data, and a second validation.
- Controls are whole tenants, held for 180 days, never twice running.
- Audit events cannot be edited or deleted by the application.

## Assumptions

Risk weights and move-out probabilities are placeholders, not research. Public holidays are not modeled. The weekly period uses UTC. The letter PDF supports Western characters only. Forecasts ignore ordinary churn and re-letting. The product does not give legal advice and contains no legal wording.

## Not built or not verified

- The pg-boss worker has not run: it needs Node 22.12+ and a Postgres server (this machine has Node 20 and no Docker). The jobs it runs are tested; locally the dev server runs them.
- No tenant email provider, so approved notices wait and nothing is applied in the demo.
- Real WhatsApp and email providers: only fakes. No webhook routes until a provider is chosen.
- Onboarding screens (create a business, add sites, upload CSVs, confirm notice periods, notice wording). The demo is created by `dev:setup`.
- Deployment packaging (Dockerfiles); rate limits are per instance (see the runbook).
- Concurrency across real connections: locks are written but PGlite has one connection.
- The live LLM intent accuracy has not been measured (needs an API key and your OK to spend).
- One organization per sign-in; switching between several is not built.
- Forecast recalibration happens once per organization; repeat calibration needs a rule.
