# Revenue Manager: a 6th AI employee for self-storage

**Built by Dharshana** as a proposal for [Landlord](https://uselandlord.com), whose AI employees already cover sales and support, debt collection, Google Ads, AEO/SEO and data analysis. This one covers **pricing**. It is an independent project, not affiliated with or endorsed by Landlord, and every business, tenant and number in it is made up.

**▶ Watch the 100-second demo:** https://youtu.be/vGOXAOdESuI

[![Revenue Manager demo video](https://i.ytimg.com/vi/vGOXAOdESuI/hqdefault.jpg)](https://youtu.be/vGOXAOdESuI)

**What it does.** Every week the Revenue Manager (named Robin in the demo) reads the operator's rent roll, finds tenants paying well below what new customers pay, and messages the owner a plan: how many increases, what they should earn after likely move-outs, and the risk. Nothing happens until the owner replies yes. A random held-back group then proves what the increases really earned after 90 and 180 days.

**How it fits next to the other five** (built today / proposed hand-off):
- *Debt Collector:* tenants behind on rent get no increase by default, and a signed webhook can flag them / the Debt Collector tells it who is being chased.
- *Sales & Customer Support:* every increase has a plain-English reason, and new-customer prices are suggested weekly / Support quotes approved prices and explains increases.
- *Google Ads Manager:* unit mix shows which sizes sit empty / ad spend goes to those sizes.
- *AEO & SEO Marketer:* owner-approved prices per size / prices online stay current.
- *Professional Data Analyst:* held-back groups measure real results / it can answer "what did pricing earn?" with a proven number.

**Design principles.** The AI never sets a price: every figure comes from fixed pricing rules the owner controls, and every number the AI writes is checked. Tenant names and contact details never reach the AI. Each operator's data is sealed off with database row-level security. Two-step sign-in, an audit log that cannot be edited, shadow mode first, hard limits, undo.

**Stack.** TypeScript, Next.js 16, Postgres (PGlite in tests), Drizzle, pg-boss, Claude for understanding messages. 310 unit and integration tests plus 23 browser tests (Playwright). Docker setup included.

The sections below are the technical notes. [HANDOFF.md](HANDOFF.md) has the file-by-file summary, [PLAN.md](PLAN.md) the design decisions, and [RUNBOOK.md](RUNBOOK.md) running and operating it. A collections assistant (payment reminders) was also built during development; it is hidden from the pitch because Landlord already has a Debt Collector, and its page is still at `/collections`.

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
| `employees` | Minimal AI-employee definitions (Revenue Manager and Collections active, Sales coming soon) |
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

## Phase 1B

- **Free rent check** at `/rent-check`: public, no sign-up. CSV or Excel is read and checked in the browser (a Web Worker); the file is never uploaded, and name, email, phone and address columns are ignored. Same pricing engine, Balanced preset. PDF summary, an opt-in "keep these rows" for import after sign-up (no personal details), and an optional summary email.
- **Sign-up and setup:** create an account, confirm email, set up two-step sign-in, add the business and first site (shadow mode), and import the kept rent-check rows. Billing day and arrears are asked, not guessed.
- **Events:** a transactional outbox; signed outgoing webhooks with retries and dead letters; signed incoming webhooks for tenant signals (arrears, move-out request, complaint). Settings → Connections. Schemas in docs/events.md (`npm run docs:events`).
- **Seasonal timing:** each site's move-out profile from its own history; increases avoid high and owner-chosen months by starting later (up to 45 days) or waiting for a later plan. The forecast uses the month's factor.
- **Better letters:** owner-approved value points (AI can only tidy the owner's own words), a market line shown only when true, locked rents/dates/contacts, preview with a real increase, and a Plain vs Value-framed test with results at 90 days (Settings → Tenant letters; Results).

## Phase 2

- **New-customer prices** (`/street-rates`, off until the owner switches it on): each Monday, a suggestion per size from occupancy, its four-week trend, days units sit empty, and enquiries sent from another system. Within the owner's limits per size (default ±15% of today's price) and at most 3% a week. Every change needs approval; systems we can't write to get a task. Daily occupancy snapshots feed a comparison with sizes that didn't change, labelled "not proof of cause".
- **Unit mix** (`/unit-mix`, and a monthly message): occupancy, six-month trend, days empty, rent per sq ft and missed enquiries per size; sizes full or empty for three months; ideas for converting empty large units into smaller ones, with the assumptions shown and a payback calculator for the owner's own conversion cost. Suggestions only.
- **Retention offers** (Settings → Retention offers, off until set up): after an increase notice goes out by email, medium- and high-risk tenants are split at random into offered and not offered. An offer is a smaller increase for prepaying N months (the owner sets N and the share of the increase still paid; there are no defaults), or a move to the cheapest smaller free size priced below the new rent. The tenant chooses on a page linked from the email; opening it changes nothing. A choice makes a task, and the original increase stands until the owner confirms. Then the smaller rent replaces it, or a move cancels it, and a letter goes out using the owner's correction-letter wording. Offers close a week before the new rent starts. Move-outs at 90 days are compared for everyone assigned, whether or not they accepted.
- **SMS and voice notes** (against fakes only): owners can link a number for text messages and choose it in Settings. Over SMS, STOP and the other opt-out words only stop texts to that number; they never pause pricing, so the owner texts PAUSE instead. Unknown numbers get no reply. WhatsApp voice notes need a speech-to-text provider (none is chosen); without one, the owner is asked to type. A transcript goes through the same parser and confirmations, and the reply starts with what was heard.

## Phase 3

- **Competitor prices** (`/competitors`): the owner or a manager types in a competitor's price or uploads a CSV (`site_id, unit_type, competitor, description, price, seen_on, source`). Every price is matched to one of the owner's own sizes and keeps its source and the date it was seen. Nothing is fetched automatically. Prices seen in the last 60 days nudge new-customer price suggestions by one step when the owner's price is more than 10% from their median, inside the same weekly limit and band. A rent increase above the cheapest fresh price for that size is flagged on the approvals page but never changed. Prices are this organization's alone.
- **Collections, the second AI employee** (`/collections`, and in chat): payment reminders by email for tenants who are behind. Balances come only from the operator's data (new optional lease columns `balance_due` and `past_due_since`; the demo gives some behind tenants a balance). Off until the owner sets the reminder days (for example 3 and 10 days after the due date; no default) and saves the wording per region. Only the latest day reached is suggested, once per past-due episode. Every reminder waits for approval in the dashboard or chat ("send reminders", then YES), expires after 3 days undecided, and is re-checked just before sending: a paid or changed balance, data over 2 days old, a missing email, or an exclusion cancels it. The email states the amount and date from the operator's records, says to ignore it if already paid, and gives the site's contact; no fees, lockouts, lien or auction wording, and no LLM. In shadow mode reminders are drafts only.
- It reuses the shared pieces: the employee definition, the chat parser and YES confirmation, proactive messages ("payment reminders ready", a new WhatsApp template `stowly_collections`), quiet hours, channels, roles and the audit log.

## After Phase 3

- **Getting started** (`/setup`, where sign-up now leads): add sites (with the site ID used in your CSVs), upload units, leases and past rent changes together (any bad row saves nothing, and every problem is listed), confirm each site's notice period, save increase and correction letter wording per country or state, switch the Revenue Manager on (still shadow mode), and make a first plan. Header-only CSV templates download from the page. Uploads up to 8 MB per file.
- **One reminder email per tenant:** a tenant with several late units (under the same letter wording) gets one email listing each unit, amount and date. Each unit's reminder is still approved, re-checked and recorded on its own.
- **Several businesses per sign-in:** "Add another business" on Getting started; a switcher at the top of every page when you have more than one. Each business stays fully separate (row-level security); the choice is a cookie that can only pick a business you already belong to.
- **Docker:** `Dockerfile` (one image for web and worker, Node 24) and `docker compose --profile app up --build` for Postgres, web and worker together. Built and run with Docker Desktop: the site, the rent check, migrations and the worker all start.

## United States first

The first launch market is the US. Defaults are now US dollars and US style: the fictional demo business uses USD, `en-US` and Central time (Texas addresses); the free rent check assumes dollars and month/day/year dates unless the file says otherwise; sign-up defaults to USD and asks for the state (for example TX) that the notice wording belongs to; the website and its example conversation use dollars. Other currencies still work per business. Notice periods and wording stay the owner's to confirm per site, because they differ by state. Texting (SMS/WhatsApp) should stay off for US tenants until consent rules are checked.

## Marketing site

`/` is the public landing page (the app itself starts at `/chat`). It has the hero and free-rent-check call to action, the "Meet your AI employees" demo built from the real chat components (scripts in `apps/web/app/(marketing)/demo-scripts.ts`, one per employee; it respects reduced motion), how it works, what-if, proven lift, control, data, a rent-check sample calculated from the built-in example, team hand-offs, seasonal timing, letters, and FAQs. SEO metadata, Open Graph image, `sitemap.xml` and `robots.txt` (the app and links are kept out of search).

Placeholders to replace (no stats, logos or testimonials were invented):
- `TODO: real booking link` for "Book a demo" (currently a placeholder mailto)
- `TODO: real stat once customers have 90-day results` in the proven-lift section
- `TODO: company details, privacy policy and terms links` in the footer
- The what-if panel on the page uses made-up example numbers, labeled as such.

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

- The pg-boss worker has run only in Docker (Node 24, Postgres 17, one worker). Two workers at once is untested. Locally the dev server runs the jobs.
- No tenant email provider, so approved notices wait and nothing is applied in the demo.
- Real WhatsApp, SMS, speech-to-text and email providers: only fakes. No webhook routes until a provider is chosen.
- Retention offers need a tenant email provider and `APP_URL`, so the demo makes none. The tenant's offer page was checked in the browser only with an invalid link; the offer flow itself is covered by tests.
- Rate limits are per instance (see the runbook).
- Concurrency across real connections: locks are written but PGlite has one connection.
- The live LLM intent accuracy has not been measured (needs an API key and your OK to spend).
- Real storage-software connectors (D50): blocked until vendor API access and documentation exist. Only the mock and CSV connectors are real.
- Competitor prices are never collected automatically; a fetcher for named public pages needs each site's terms checked first.
- Collections never writes to the operator's system, and nothing records payments: they show up in the next import.
- Forecast recalibration happens once per organization; repeat calibration needs a rule.
