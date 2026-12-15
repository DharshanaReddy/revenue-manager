# Revenue Manager (working name Stowly): hand-off

The final summary of the build (7 Dec 2026). Phases 1, 1B, the marketing site, Phase 2 and Phase 3 are complete and approved.
Saved at `C:\Users\DELL\OneDrive\Desktop\Stowly` (synced by OneDrive) and in the public GitHub repository `DharshanaReddy/revenue-manager` (renamed from `stowly` on 15 Dec 2026; `main` and `phase-1` match). Nothing is deployed.

- Decisions and their reasons: [PLAN.md](PLAN.md). D1–D50 are numbered; Phase 3 choices were made with the safest option and are listed in section 10.
- Operating it: [RUNBOOK.md](RUNBOOK.md). Partner events: [docs/events.md](docs/events.md).
- Verified at hand-off: `npm run check` (types, lint, 308 unit and integration tests) and `npm run e2e` (21 browser tests) all pass.
- **9 Dec 2026, pitch version:** rebranded as "Revenue Manager, built by Dharshana", a proposal for a 6th AI employee for Landlord (uselandlord.com), not affiliated. The product name and pitch details live in `packages/config` (`PRODUCT`, `PITCH`). The landing page shows only the Revenue Manager and how it would work with Landlord's five employees; Collections is hidden from the nav, website and video (its page and code remain). The site is kept out of search. Video: `demo-video/revenue-manager-demo.webm` (`npm run demo:video`). Verified: 310 tests and 23 browser tests pass.

---

## 1. How to run it

Needs Node 20.19+ (Node 24 recommended; the production worker needs 22.12+). Docker is optional.

```
npm install
npm run check                    # types, lint, unit and integration tests (PGlite, no Docker needed)
npx playwright install chromium  # first time only
npm run e2e                      # builds the app and drives it in Chromium on port 3100 (stop `npm run dev` first)
```

**Local app with the fictional demo**

1. Copy `.env.example` to `.env` and set `AUTH_SECRET` (the file says how).
2. `npm run dev:setup` creates a fictional operator (3 sites, about 600 units) and a demo sign-in. The details are saved to `.data/demo-login.json`, which git ignores.
3. `npm run dev`, then open http://localhost:3000. The app starts at `/chat`; `/` is the marketing site and `/rent-check` is the free rent check.
4. Sign-in always needs a second step. `npm run dev:code` prints the current 6-digit code.

Without `DATABASE_URL`, data lives in `.data/pglite` and only one process can open it, so stop `npm run dev` before running a script against it. With Docker, run `docker compose up -d` and set `DATABASE_URL` to use Postgres. Locally the web server runs the scheduled jobs every minute; in production `npm run worker` runs them through pg-boss.

Other commands: `npm run seed` prints the demo's first plan; `npm run eval:intents` scores the chat command parser for free (`-- --live` calls Claude and costs money); `npm run docs:events` regenerates docs/events.md.

**Environment variables:** `AUTH_SECRET` and `APP_URL` are always required, and `DATABASE_URL` is required in production. `ANTHROPIC_API_KEY`, `METRICS_TOKEN`, `CLIENT_IP_HEADER` and `RUN_JOBS_IN_WEB` are optional. The RUNBOOK settings table explains each one. Never commit `.env`.

---

## 2. File-by-file summary

### Root

| File | What it is |
|---|---|
| `package.json`, `package-lock.json` | npm workspaces (`packages/*`, `apps/*`), scripts, pinned dev tools |
| `tsconfig.json`, `eslint.config.js`, `vitest.config.ts` | Strict TypeScript, lint rules, test runner |
| `.env.example` | Local settings with explanations; copy to `.env` |
| `docker-compose.yml` | Local Postgres; `--profile app` adds web and worker |
| `Dockerfile`, `.dockerignore` | One image (Node 24) for web and worker; not yet built |
| `.gitignore`, `.gitattributes` | Ignores `.env`, `.data/`, builds |
| `PLAN.md` | Step-0 plan and every decision, D1–D50 |
| `README.md` | Overview, what each phase added, guardrails, assumptions, what isn't built |
| `RUNBOOK.md` | Parts, settings, what runs when, monitoring, failure handling, security notes |
| `HANDOFF.md` | This file |
| `docs/events.md` | Generated event catalogue for partners (webhooks in and out) |

### `packages/core`: pure logic (browser-safe, no I/O)

| File | What it does |
|---|---|
| `money.ts` | Integer minor units, exact arithmetic, parsing, `formatMoney`, price endings and rounding (D13) |
| `dates.ts` | Calendar dates as ISO strings, time-zone-aware local dates, notice periods |
| `settings.ts` | Settings schema and defaults (limits, modes, quiet hours, Collections days) with validation |
| `pricing-engine.ts` | `priceLease`: the only source of a rent figure. Base increase, occupancy, caps, risk (D5), rounding, recheck |
| `forecast.ts` | Expected extra revenue and move-out risk; placeholder assumptions (D15) |
| `experiments.ts` | Holdout assignment by tenant, stratified, 180-day hold (D1–D3); intention-to-treat results |
| `rng.ts` | Seeded random numbers, so assignments can be reproduced |
| `seasonality.ts` | Each site's move-out rate by month and how start dates are moved (D37) |
| `notice-styles.ts` | Value points and the Plain vs Value-framed letter test (D36) |
| `rent-check.ts` | The free rent check that runs in the visitor's browser |
| `street-rates.ts` | New-customer price suggestions (D39–D40) and the competitor signal and flag (D46) |
| `unit-mix.ts` | Measures per size and conversion ideas (D43) |
| `offers.ts` | Retention offer pricing (D42) |
| `collections.ts` | Reminder day marks and reminder wording (D47–D49) |
| `index.ts` | Exports |
| `test/*.test.ts` | Unit and property tests, one file per area |

### `packages/db`: database

| File | What it does |
|---|---|
| `src/schema.ts` | Organization tables: sites, units, leases, plans, recommendations, notices, street rates, offers, competitor prices, payment reminders, audit log and others |
| `src/auth-schema.ts` | Global sign-in tables (users, sessions, second factor) |
| `src/chat-schema.ts` | Chat threads, linked channels, owner messages waiting to be sent |
| `src/events-schema.ts` | Event outbox, webhook endpoints, deliveries |
| `src/index.ts` | Connection, migrations, and `withOrg` (each request runs as one organization under row-level security) and `lockOrg` |
| `migrations/0000`–`0015_*.sql` | Hand-written migrations. Each new table gets forced row-level security, the `org_isolation` policy and grants |
| `drizzle.config.ts` | Used only to compare against the generated schema |
| `test/isolation.test.ts` | Proves one organization cannot read or write another's rows |

### `packages/connectors`: where operator data comes from

| File | What it does |
|---|---|
| `types.ts` | Normalized records keyed by the operator's own IDs; `null` means not supplied and is never guessed |
| `csv.ts` | CSV templates and parsers for units, leases (now including `balance_due` and `past_due_since`), rate history and competitor prices. Any bad row rejects the whole file |
| `mock.ts` | Fictional, repeatable data for development |
| `stubs.ts` | Storable/SiteLink, storEDGE, Storeganise: throw "not configured". No guessed APIs |
| `README.md` | What each vendor must provide before a real connector is built |

### `packages/workflows`: everything that changes data (role checks, audit, organization-scoped)

| File | What it does |
|---|---|
| `base.ts` | Context, roles, `WorkflowError`, audit logging |
| `onboarding.ts`, `setup.ts` | Sign-up setup in shadow mode; notice periods and wording confirmed per site |
| `runs.ts` | Weekly plan: engine inputs, recommendations, skips, holdouts |
| `approvals.ts` | Approve, edit or skip items, with the same caps as the engine; safe to repeat |
| `notices.ts`, `notice-styles.ts` | Tenant notices (claim, send, record with retries) and the letter test |
| `apply.ts` | Applies rent changes only after a successful notice, on fresh data, after revalidation |
| `revert.ts` | Cancel before a notice; revert and send a correction after |
| `outcomes.ts`, `report.ts` | 90/180-day outcomes, proven lift, weekly report |
| `signals.ts` | Incoming tenant signals (arrears, move-out request, complaint) hold or drop increases |
| `seasons.ts` | Per-site seasonal profiles |
| `street.ts` | New-customer price suggestions, decisions, apply or task |
| `unit-mix.ts` | Read-only unit-mix numbers |
| `offers.ts` | Retention offers: assignment, tenant choice, owner confirmation |
| `competitors.ts` | Competitor prices: add, remove, CSV import, fresh prices, approval flags |
| `collections.ts` | Collections: settings, who is behind, planning, decisions, expiry, re-checked sending |
| `connections.ts` | Webhook connections (secret shown once, stored encrypted) |
| `privacy.ts` | Tenant data export and erasure |
| `demo.ts`, `seed-cli.ts` | The fictional demo operator |
| `index.ts` | Exports |
| `test/workflows.test.ts` | Integration tests against PGlite |

### `packages/conversation`: the chat

| File | What it does |
|---|---|
| `actions.ts` | The closed action schema and the exact-command parser (works without the LLM) |
| `pipeline.ts` | Message → action → references resolved in code → confirmation → YES → workflow |
| `plan.ts` | Read-only plan loading for resolving "unit 214", sizes and so on |
| `questions.ts` | Read-only answers; every figure comes from code |
| `explanations.ts` | Optional LLM rewording of explanations, number-checked |
| `proactive.ts` | Messages the product starts (plan ready, reminders, report, Collections) |
| `identity.ts`, `links.ts` | Linking WhatsApp, SMS and email; signed reply addresses and single-use links |
| `parts.ts` | Typed message parts for every renderer |
| `eval/` | Intent fixtures and the eval runner |
| `test/conversation.test.ts` | Parser, pipeline and confirmation tests |

### Other packages

| Package / file | What it does |
|---|---|
| `assistant/src/llm.ts` | Claude client (claude-opus-5-5, low effort), structured outputs, versioned prompts |
| `assistant/src/index.ts` | Replaces tenant names and contact details with tokens before any LLM call (D10) |
| `assistant/src/explain.ts`, `value-points.ts` | Explanations from code-formatted facts; tidying the owner's own letter wording |
| `assistant/prompts/*.md` | Versioned prompts: intent, explain, value points |
| `messaging/src/whatsapp.ts`, `sms.ts`, `email.ts` | Channel interfaces and fakes (no vendor chosen) |
| `messaging/src/deliver.ts` | Sending owner messages: quiet hours, one non-urgent message a day, retries |
| `messaging/README.md` | What a real WhatsApp, SMS or email provider must implement |
| `jobs/src/index.ts` | The scheduled steps (plans, expiry, notices, Collections, apply, alerts, reports, delivery) |
| `employees/src/index.ts` | AI employee definitions: Revenue Manager and Collections active, Sales coming soon |
| `events/src/*` | Event catalogue, outbox, HMAC signing, URL safety checks for owner-entered webhooks |
| `auth/src/index.ts` | Password and TOTP sign-in (Better Auth), rate limits |
| `ops/src/index.ts` | Logs that keep IDs only, counters, Prometheus output |
| `config/src/index.ts` | Product and AI names, WhatsApp template texts |
| `chat-ui/src/index.tsx` | Shared chat components, used by the app and the marketing demo |

### `apps/web`: Next.js app

| Path | What it is |
|---|---|
| `app/(app)/chat` | Chat with streamed replies and approval cards |
| `app/(app)/inbox` | Approvals: summary, filters, edit, bulk actions, what-if, competitor flags |
| `app/(app)/street-rates`, `competitors`, `unit-mix`, `collections` | Phase 2 and 3 pages |
| `app/(app)/report`, `history`, `tasks`, `results` | Weekly report, audit history, manual tasks, proven lift |
| `app/(app)/setup` | Getting started: sites, notice periods, letter wording, rent-roll upload, switch on, first plan |
| `app/(app)/org-actions.ts` | Switching between a person's own businesses |
| `app/(app)/settings` | Mode, pause, limits, channels, letters, offers, seasons, connections, tenant data |
| `app/(app)/layout.tsx` | Navigation, shadow-mode and paused banners |
| `app/(marketing)` | Landing page, employee demo and scripts, Open Graph image |
| `app/rent-check` | Free rent check (browser worker, PDF) |
| `app/sign-in`, `sign-up`, `setup-2fa`, `welcome`, `no-access` | Sign-in and first-time setup |
| `app/l/[token]`, `app/offer/[token]` | Signed links from emails; tenant offer page (a GET never acts) |
| `app/api/*` | Auth, chat stream, incoming events, metrics, rent-check email, tenant export |
| `lib/session.ts`, `server.ts`, `thread.ts`, `limits.ts`, `labels.ts`, `jobs-local.ts` | Session checks, server wiring, chat thread, rate limits, labels, local job runner |
| `instrumentation.ts` | Starts local jobs when there is no Postgres |
| `scripts/dev-setup.ts`, `totp.ts` | Demo setup and the sign-in code |

### `apps/worker` and `e2e`

| File | What it does |
|---|---|
| `apps/worker/src/main.ts` | pg-boss worker: a tick every 5 minutes and daily work at 03:15 UTC |
| `e2e/server.ts`, `playwright.config.ts` | Production build on port 3100 with a fresh database |
| `e2e/app.spec.ts`, `marketing.spec.ts`, `rent-check.spec.ts` | Browser tests; the rent-check test proves the file never leaves the browser |

---

## 3. What real connectors and providers need

Nothing below has been built against a guessed API. Each one needs the vendor's own documentation and credentials first.

| What | Needed before building | Where it plugs in |
|---|---|---|
| **Storage software** (Storable/SiteLink, storEDGE, Storeganise) | Partner access and terms that allow rent automation; official API docs and a sandbox; per-operator credentials; read access to sites, sizes, units, leases, payment status, balance and past-due date, rate history; optional rent writes with effective dates and idempotency; rate limits | Replace the stubs in `packages/connectors/src/stubs.ts` (see its README). Until then, CSV import and manual tasks |
| **Tenant email** (notices, offers, Collections reminders) | A provider account, a sending domain with SPF, DKIM and DMARC, and a bounce/complaint webhook | Pass a mailer to the jobs (`packages/jobs`). Without it, notices and reminders wait and nothing is applied |
| **Owner email** (chat by email) | The same, plus an inbound-parse route for the reply domain | `EmailProvider` in `packages/messaging` |
| **WhatsApp** | A verified business account, a registered number, approved templates (texts in `packages/config`), app secret | `WhatsAppProvider`, plus a webhook route at `/api/webhooks/whatsapp` (not added until a provider is chosen) |
| **SMS** | A provider, a number, and its own STOP handling checked against local rules | `SmsProvider` |
| **Speech-to-text** (WhatsApp voice notes) | A provider and its data terms | Voice notes ask the owner to type until then |
| **Claude** | `ANTHROPIC_API_KEY` and data terms. Optional: the parser and buttons work without it | `packages/assistant` |
| **Competitor price fetcher** | A list of named public pages and each site's terms checked | Not built; prices are entered by people (D45) |
| **Hosting** | Postgres 15+, a web host that runs containers, one or more workers, a proxy that sets the client address header | `Dockerfile`; see RUNBOOK |

---

## 4. TODOs

**Waiting on you**
- Launch market: **United States** (decided). Which states first? Notice periods, letter wording, Collections and SMS consent rules differ by state. **Don't switch Collections or texting on for real tenants until a US lawyer has checked them.**
- Two workers at once on real Postgres is still untested.
- An OK to spend money on the live LLM intent test (`npm run eval:intents -- --live`).
- Vendor access, email and messaging providers (section 3).

**In the code**
- Marketing site placeholders: `TODO: real booking link`, `TODO: real stat once customers have 90-day results`, `TODO: company details, privacy policy and terms links` (in `apps/web/app/(marketing)/page.tsx`).
- Rate limits are per instance, so they need a shared store with more than one web server.
- Collections: payments only show up through the next import.
- Repeat forecast calibration needs a rule (it calibrates once per organization).

---

## 5. Assumptions

- Risk weights, move-out probabilities and pricing defaults are placeholders, not research (D14, D15).
- One currency per organization; no conversion (D11). The letter PDF supports Western characters only.
- Public holidays are not modeled. The weekly period uses UTC; site dates use each site's time zone.
- Forecasts ignore ordinary churn and re-letting.
- No data is pooled across organizations; every organization table has forced row-level security.
- The LLM never decides a number and never sees tenant names or contact details.
- The product gives no legal advice and contains no legal wording: the owner supplies and confirms notice and reminder wording.
- Phase 3 choices (D45–D50 and the list after them in PLAN.md section 10) were made with the safest option and can be changed.
- The demo's tenants, balances and competitor prices are made up. The marketing site has no invented stats, logos or testimonials.
