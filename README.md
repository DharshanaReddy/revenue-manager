# Stowly

AI Revenue Manager for self-storage operators. See [PLAN.md](PLAN.md) for approved decisions.

**Status: Phase 1, steps 1-9 (back end). There is no web app, chat, or AI yet.**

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
- Reminder at halfway to expiry, shadow-mode screens, data export, metrics, LLM, messaging, dashboard, chat.
- Forecast recalibration happens once per organization; repeat calibration needs a rule.
