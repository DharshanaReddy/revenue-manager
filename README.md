# Stowly

AI Revenue Manager for self-storage operators. See [PLAN.md](PLAN.md) for approved decisions.

**Status: Phase 1, steps 1-11 (back end and chat engine). There is no web app or chat screen yet.**

## Run

    npm install
    npm run check   # types, lint, tests
    npm run seed    # fictional demo; in-memory unless DATABASE_URL is set

Works on Node 20.19+; Node 24 recommended. Tests use PGlite (in-process Postgres), so Docker is optional for now. With Docker running, `docker compose up -d` starts Postgres.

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
| `conversation` | Commands, closed action schema, reference resolver, confirmations, answers, identity links |

## Chat

Message -> exact-command parser (no LLM) or Claude with a closed schema -> references resolved in code -> confirmation built from real data -> YES from the same person within 30 minutes -> the same workflow functions the dashboard uses. Answers are written by code from read-only queries; the LLM only picks the topic. Tenant names, emails and phone numbers are replaced before any text reaches the LLM.

    npm run eval:intents          # free: scores the exact-command parser (34/34 required)
    npm run eval:intents -- --live  # calls Claude for the other 24 messages; costs money

The LLM runs on claude-opus-5-5 at low effort with Anthropic's automatic refusal fallback (beta). Set ANTHROPIC_API_KEY to use it; without it everything still works through exact commands and templates.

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

- Worker and weekly schedule (pg-boss); apply, notice and expiry functions exist but nothing calls them on a timer.
- Concurrency across real connections: locks are written but PGlite has one connection.
- Reminder at halfway to expiry, data export, metrics, dashboard, chat screen and components, WhatsApp and email adapters, proactive messages.
- The live LLM intent accuracy has not been measured (needs an API key and your OK to spend).
- Chat cannot reply after a pause in the middle of a request; streamed replies arrive with the web app.
- Forecast recalibration happens once per organization; repeat calibration needs a rule.
