# Stowly: Step 0 plan

Status: **awaiting approval**. No product code has been written.

Section 1 lists the decisions I need from you. Each has a recommendation, so "go with your recommendations" is a complete answer. Anything I don't mention, I'll build as the spec says.

---

## 1. Decisions needed

### 1A. Where the spec conflicts with itself or wouldn't work as written

**D1. Holdouts must last longer than one weekly run.** Runs are weekly, control lasts "this cycle", and results are read at 90 and 180 days. As written, a control tenant is eligible again next week, so no control group would exist at day 90.
*Recommend:* assign a tenant once, when they first qualify in approve or auto mode. Controls stay held for a 180-day window, then can't be controls in the next window. Cost: the extra revenue from about 10% of qualifying tenants is delayed by up to six months. The owner must see that during setup. Shadow runs assign nobody.

**D2. Randomize by tenant, not lease.** A tenant with two units could be in both groups, and one notice covers all their units.
*Recommend:* randomize by tenant, stratified by site and the unit type of their highest-rent unit. Treat tenants as clusters in the analysis. Store the assignment per lease as specified.

**D3. Analyze by assignment, not by who was actually raised.** If the owner rejects risky tenants after assignment, comparing only raised tenants with controls flatters the result.
*Recommend:* count every assigned tenant in their original group (intention-to-treat). Also show how many of the treatment group were actually raised. Assign only leases that already have a valid recommendation.

**D4. Most single operators won't reach a conclusive move-out result.** Illustrative calculation: 15% baseline move-outs, 80% power, 90% two-sided confidence, independent tenants.

| Move-outs, control → raised | Total tenants, 10% holdout | Total tenants, 20% holdout | Total tenants, 50/50 |
|---|---:|---:|---:|
| 15% → 25% | 918 | 540 | 390 |
| 15% → 20% | 3,594 | 2,072 | 1,423 |
| 15% → 18% | 9,887 | 5,648 | 3,780 |

The notice-style test (50/50) has the same problem, and pooling across organizations is ruled out.
*Recommend:* keep 10%, accumulate results across runs, and show a setup estimate of when a result is likely. Say "inconclusive" when the interval includes zero. Suggest a minimum of 30 controls and 100 treated before showing any figure. Marketing copy should promise **measurement**, not a guaranteed verdict.

**D5. Risk is circular and its reduction often does nothing.** Risk depends on increase size, but also changes it, and caps come last. For unit 214 in the spec: 34 × 50% × 1.25 = £21.25. A medium-risk reduction gives £15.94, still above the £9.50 cap. The reduction has no effect.
*Recommend:* base → occupancy modifier → caps → score on the capped increase → risk modifier → round → recheck. Unit 214 stays at £9 if low risk, and becomes £7 if medium.

**D6. Weekly runs defeat the seven-day expiry.** Each run invalidates pending items, so an owner who takes six days gets a new plan anyway.
*Recommend:* keep the rule. Say "Updated plan, 3 changes since last week" instead of presenting it as new. Links from the old plan explain that it was replaced.

**D7. Approve button versus mandatory confirmation.** The demo goes straight from Approve to "Approved ✓", but chat rule 3 requires confirmation.
*Recommend:* Approve changes the card in place to "Confirm 38 increases, +£X/month?" with Confirm and Cancel. The marketing demo shows this step. Signed links open the confirmation page; a GET never executes anything, because email scanners follow links.

**D8. Streaming versus number validation.** A number can't be checked after the owner has read it.
*Recommend:* validate a sentence at a time before showing it. Numbers are placeholders filled by code, such as `{{extra_monthly}}`, which also works for Q&A.

**D9. Missing actions and states.** Chat reverts are in the E2E test but not the action schema.
*Recommend:* add `revert(ids)`, `resume`, and `choose_notice_style(style)`. Add these states: `cancelled`, `awaiting_mail_confirmation`, `notice_failed`, `awaiting_manual_apply`, `held`, `deferred`. Skips live in a `LeaseSkip` table rather than as fake recommendations.

**D10. "No tenant names to the LLM" versus owner free text.** Owners will type names.
*Recommend:* replace known tenant names, emails, phones and addresses with tokens before the LLM call and resolve them in code afterwards. Misspelled names could slip through, so this reduces the risk but doesn't remove it. Use contractual data terms with the LLM provider as well.

**D11. Currency.** The spec sets it on both the organization and the site.
*Recommend:* one currency per organization. Sites inherit it, and imports in any other currency are rejected. No conversion.

**D12. The demo numbers don't add up.** £1,140 across 38 is £30 each, which needs average rents of at least £300 under a 10% cap, while the example unit is £95. "38 tenants", "38 increases" and "4 held back" are also inconsistent unless 42 qualified.
*Recommend:* generate every demo figure by running the real engine on the seed data.

### 1B. Money

**D13. Price format.** *Recommend:* whole currency units by default, with `.00`, `.50`, `.95` and `.99` endings available. Always round down to the nearest allowed price. This reproduces the spec's £95 → £104.

**D14. Risk score defaults** (all in config and documented as heuristics):

| Factor | Points |
|---|---:|
| Increase as % of rent | linear, 0 at 0% to 40 at 15% or more |
| Under 12 months' stay | 20 |
| Late payment in last 6 months | 25 |
| Increase in last 18 months | 15 |

Low < 30, medium 30–59, high ≥ 60. Late-payment history isn't in the spec's data model, so I'll add an optional import field. If absent, it adds no points and the recommendation says "payment history unknown". *Alternative:* treat unknown as late.

**D15. Baseline 90-day move-out probability caused by an increase.** These are placeholders, not research, and will be labeled that way. You may have better domain figures.

| Increase | Low | Medium | High |
|---|---:|---:|---:|
| ≤ 5% | 1% | 2% | 4% |
| > 5–10% | 3% | 5% | 8% |
| > 10–15% | 5% | 8% | 13% |
| > 15% | 8% | 12% | 18% |

**D16. Forecast formula.** It ignores ordinary churn, which overstates gains, and ignores re-letting at street rate, which understates them. *Recommend:* use your formula unchanged as v1 and disclose both limits in "How we estimate this".

**D17. Calibration.** The estimate is treatment minus control, which is noisy and can be negative. *Recommend:* shrink toward the default table, limit to 0–50%, and require 100 treated and 30 control outcomes per band. Otherwise keep the defaults.

### 1C. Notices and legal behavior

**D18. Failed notice means no increase.** *Recommend:* never apply unless email was accepted and didn't bounce, or a person confirmed the letter was mailed. The notice period starts from that successful send or confirmed mailing date. A later bounce blocks the apply.

**D19. When notices go out.** *Recommend:* 9am site time on the next business day, at least two hours after approval, so there is an undo window.

**D20. What STOP does.** *Recommend:* immediately stop proactive messages, new runs and unsent notices. Increases already noticed are **held**, not silently cancelled. Stowly then asks whether to resume them or cancel with a correction notice. STOP itself needs no confirmation.

**D21. Stale CSV data at send or apply time.** Most operators will use CSV, so "fresh" data may be a week old. *Recommend:* data must be at most 48 hours old to send a notice or apply a rent. Otherwise hold and ask for an upload, with reminders 7 and 2 days ahead. If the effective date passes, don't backdate; require a new notice.

**D22. A lease missing from a re-import.** *Recommend:* never assume a move-out. Mark it `missing_from_import`, hold its increase, and ask the owner.

**D23. Late or manual applies.** *Recommend:* `applied` and `RateHistory` are recorded only when the owner confirms or an import shows the new rent. "Rent paid" uses billed rent and is labeled that way unless payment data is imported.

**D24. Billing dates.** *Recommend:* a billing day of 29–31 falls on the last day of shorter months. If a tenant's units bill on different days, one notice lists each date.

**D25. Changing modes.** *Recommend:* only owners can enable auto mode. It needs a typed confirmation naming the limits (`ENABLE AUTO`). Auto decisions also wait out the D19 undo window.

**D26. Get legal advice before real tenants.** From general knowledge, not verified and not legal advice, ask counsel about:
- US state rules on algorithmic or personalized pricing. New York and California have legislated here. Personalized-pricing disclosure rules may matter because tenure and late payments feed the score.
- Storage-specific rent-increase notice and disclosure rules.
- UK/EU GDPR profiling and the holdout experiment, plus consumer-contract terms.
- Military-tenant protections.

**Which country or states launch first?** I'll design a `required_wording` slot per jurisdiction and leave it empty. I won't write legal wording.

### 1D. Setup choices

- **D27. Project folder and GitHub.** I need a permanent folder. I'll work in local git and won't push unless asked.
- **D28. Node.** Installed: 20.20.2. Current Vitest and pg-boss require Node 22.12 or later. *Recommend:* you install Node 24.
- **D29. Docker.** Docker 27.3.1 is installed, but the engine isn't running. Start Docker Desktop before Phase 1.
- **D30. Accounts.** None needed for Phase 1. An Anthropic key is optional; tests use recorded fixtures, though live parsing accuracy can't be measured without it. WhatsApp and email use local fakes.
- **D31. Marketing site order.** It depends on chat components and the rent check. *Recommend:* after Phase 1B, before Phase 2.
- **D32. AI's default name.** The spec's example uses "Sam". *Recommend:* "Robin". I haven't checked trademarks for "Stowly" or any other name.

---

## 2. Stack

Your preferred stack stands, with these choices:

| Area | Choice | Reason |
|---|---|---|
| ORM | **Drizzle**, not Prisma | Prisma's npm `latest` is an 8.0 release candidate; Drizzle has straightforward transaction-scoped RLS. Drizzle is still pre-1.0, so it's pinned exactly. |
| Isolation | **Scoped data layer and Postgres RLS** | One missed filter can't leak data. The app uses a non-owner DB role, with forced RLS. |
| TypeScript | **5.9 or 6.0**, not 7 | typescript-eslint currently supports versions below 6.1. |
| Workspaces | npm workspaces | pnpm isn't installed, and npm is enough. |
| Auth | Better Auth | Intended for magic links and TOTP; confirmed with a spike first. Roles stay in our code. |
| UI | Tailwind with our own components | Original design, shared with marketing demo. |
| Email and WhatsApp | Interfaces with local fakes | Choose a vendor later. Real adapters are written from official docs only. |
| Spreadsheets (1B) | Chosen in 1B | The npm `xlsx` package looks unsuited: its release is old. Security review first. |

Next.js, PostgreSQL, pg-boss, Zod, Vitest, fast-check, Playwright, Anthropic and Docker Compose are as you specified.

---

## 3. Architecture

```
apps/
  web/               Next.js: dashboard, chat, API routes, webhooks, /rent-check, marketing
  worker/            pg-boss jobs: runs, notices, apply, outcomes, reports, outbox
packages/
  config/            product name, AI name, engine and forecast defaults
  core/              NO Node APIs: money, dates, seeded RNG, schemas,
                     pricing-engine, forecast, seasonality, experiment maths
  db/                schema, migrations, RLS, scoped data access
  connectors/        interface, CSV, mock, documented stubs
  workflows/         runs, transitions, approvals, notices, apply, revert
  employees/         minimal AI-employee base and revenue-manager
  conversation/      threads, intents, resolver, confirmations, proactive messages
  messaging/         ChatChannel and tenant channels, with fakes
  assistant/         LLM client, prompts, validators, read-only tools
  events/            outbox, webhooks (1B)
  chat-ui/           ChatHeader, ActivityChip, MessageBubble, ApprovalCard, ResultChip
  insights/          Phase 2
```

Boundaries enforced by lint and tests:
- `core` imports nothing from Node, the DB, or the network. It's compiled against a browser target.
- Only `pricing-engine` constructs a proposed rent.
- `assistant` can't import `workflows`. It returns a proposed action, and `conversation` resolves, confirms and calls workflows.
- Dashboard, chat, email and signed links call the same workflow functions.
- Status transitions live in one table, with a conditional update so concurrent decisions can't both win.

```
message → verify sender → deduplicate → deterministic parser ─┐
                                    └→ LLM → closed schema ───┤
                                                              ▼
                  resolve in code → clarify or confirm → workflow → result chips
```

**Arithmetic.** Money is integer minor units, percentages are integer basis points, and modifiers are rational. Intermediate values stay exact until the final rounding. Occupancy = occupied ÷ rentable units, excluding units marked out of service. Bands are half-open (`80 ≤ x < 90`), so 89.5% isn't in a gap.

**Reproducibility.** Every run stores a hash of its inputs, the settings snapshot, the seed, and the engine and forecast versions, so it can be replayed.

---

## 4. Data model

Everything in spec 1.2 is kept, with `org_id` on every organization-owned row and composite foreign keys so a row can't reference another organization. Additions:

| Addition | Purpose |
|---|---|
| `LeaseSkip` | skips grouped by reason |
| `Import`, `ImportRowError`, `SiteFreshness` | CSV audit, row errors, staleness |
| `WhatIf` | a what-if saved only if the owner applies it |
| `HoldoutWindow`, plus window end on `HoldoutAssignment` | D1–D3 |
| `CalibrationVersion` | per-organization probabilities |
| `Conversation`, `Message` (typed parts), `ChannelIdentity` | chat-first |
| `PendingConfirmation` | action hash, user, expiry, single use |
| `InboundReceipt`, `IdempotencyKey` | duplicate delivery |
| `SignedLink` | hashed token, user, expiry, used at |
| `ManualTask` | manual applies and confirmed mailings |
| `ExperimentAnalysis` | stored results with their method version |
| `OutboxEvent`, `WebhookEndpoint`, `WebhookDelivery` | 1B |

`AuditEvent` is append-only: the app role has no update or delete rights. Audit records use tenant IDs only, so erasing a tenant doesn't break the history.

---

## 5. Integrations

- **CSV (main path):** units, leases and rate-history templates. Preview, row errors, then one atomic commit. Upsert on the operator's own IDs.
- **Mock connector:** 3 sites, about 600 units, fixed seed, with a write-capable and a read-only variant.
- **Storable/SiteLink, storEDGE, Storeganise:** stubs that return "not configured", plus a README of access to request. No invented endpoints.
- **WhatsApp:** fake provider covering templates, the 24-hour window, buttons, signatures and duplicates. Real adapter waits for credentials.
- **Email:** local capture inbox and simulated inbound replies. Inbound identity requires a signed reply address as well as a matching sender, because From addresses can be forged.
- **LLM:** a small model for intents and explanations, a stronger one for Q&A, both set in config. Exact-command parsing needs no LLM.

---

## 6. Build order

Each step ends with tests, lint and types green.

**Phase 1** 🛑 at the end
1. Workspace, Docker Compose, CI scripts, `.env.example`
2. Money, dates, RNG and schemas, with property tests
3. Pricing engine, then forecast and simulation
4. DB schema, RLS, scoped access, cross-organization tests
5. Auth, roles, TOTP, onboarding, notice-period confirmation
6. CSV import, mock connector, seed
7. Experiment assignment, outcomes, bootstrap, calibration
8. Status machine, runs, locks, shadow mode
9. Approvals, notices, PDF, apply, manual tasks, revert
10. AI-employee base and assistant (explanations, tools, fallbacks)
11. Chat components, in-app chat and simulator, intents, confirmations, 50+ message eval
12. WhatsApp and email adapters against fakes; proactive messages, quiet hours
13. Dashboard inbox, what-if, history, settings, signed links
14. Weekly report, Q&A, observability, data export and deletion
15. Full E2E, security pass, README and runbook

I suggest an **extra informal check-in after step 9**, when all money and notice logic exists but before the interface is built on top.

**Phase 1B** 🛑 rent check → events → seasonality → notice styles. For rent rolls without vacant units, occupancy is unknown: I'd use a neutral ×1.0, state it beside the headline, and not claim the floor was checked.

**Marketing site** 🛑 → **Phase 2** 🛑 → **Phase 3** 🛑

Main risks: date and notice logic, isolation, intent accuracy, and overstating experimental results. Those get the deepest tests.

---

## 7. To start

1. Approve this plan, or list D-numbers to change.
2. Name the **launch country or states** (D26).
3. Choose a **project folder** (D27).
4. Install **Node 24** and start **Docker Desktop** (D28, D29).

---

## 8. Phase 1B decisions (approved 3 Dec 2026)

**D33. Outside signals about a tenant** (`tenant.became_delinquent`, `tenant.move_out_requested`, `tenant.complaint_logged`). Increases not yet noticed are dropped with a visible reason, and the tenant counts as high risk in the next 90 days of plans. Increases already noticed are **flagged to the owner**, who chooses undo (correction notice) or keep. Nothing changes for a noticed tenant without a person deciding. *(Owner's choice.)*

**D34. Spreadsheets.** `read-excel-file` (maintained, MIT, read-only, runs in the browser). Not the npm `xlsx` package, whose npm release is from 2022 with known advisories.

**D35. Rent check gaps, stated, never filled.** No vacant units in the file: occupancy unknown, so a neutral ×1.0 and the occupancy floor is not checked (said beside the headline). No payment-status column: nobody is excluded for arrears (said). Billing day does not affect price; the check does not compute dates. No move-in dates or no street rates: those rows are skipped with the reason, not guessed.

**D36. Notice-style experiment.** Runs only once the owner has approved value points; until then every notice is Plain. Assignment is per notice within the treatment group, 50/50, stratified by site and risk band, seeded and stored.

**D37. Seasonal timing.** An effective date in a high move-out month moves later only (so the notice period still holds), to the first billing date after that month, if that is within 45 days. Otherwise the increase is deferred to a later plan with reason `SEASONAL_DEFER`. Neutral profile under 24 months of history.

**D38. Minimal onboarding.** Needed for the rent check's opt-in import: sign up, confirm email, two-step sign-in, name the business and first site, import (shadow mode). Notice periods and wording are confirmed later in Settings before leaving shadow mode, as now.

---

## 9. Phase 2 decisions (approved 4 Dec 2026)

**D39. Street-rate changes need approval** *(owner's choice)*. A weekly plan of street-rate suggestions per unit type per site waits for a yes in chat or the dashboard, like rent increases. Applied through the connector when it can write street rates, otherwise as a manual task.

**D40. Street-rate guardrails.** At most **3% per week** by default *(owner's choice)*, plus a minimum and maximum per unit type. Until the owner sets them, the limits are ±15% of the rate when street-rate pricing was switched on (stored, so they don't drift). Signals: occupancy and its 4-week trend, average days vacant, and enquiry volume where it exists (from `sales.enquiry_volume` events). The rule is a documented heuristic, like the rent engine, not research. Effects are reported as before/after comparisons with matched unit types, labelled "a comparison, not proof of cause".

**D41. Occupancy history.** Occupancy per unit type is snapshotted at every import and daily, and each unit records when its status last changed, so trends and days vacant come from stored data only.

**D42. Retention offers: the owner confirms first** *(owner's choice)*. Offers are off until the owner configures them, and only go to medium- and high-risk tenants. Two kinds: a smaller increase for prepaying N months, and moving to a cheaper vacant size. Both are priced by the engine within the guardrails. A tenant accepts through a signed link; that creates a task. The original increase stands until the owner confirms the prepayment was taken or the move arranged; then the smaller increase replaces it, or the original is cancelled for a move, with a confirmation letter. Measured against similar tenants who weren't offered one.

**D43. Unit-mix advice is suggestions only**, sent monthly with "Interested / Not now / Show the numbers". Never acted on automatically.

**D44. SMS and WhatsApp voice notes** are built against fakes. Transcription needs a speech-to-text provider that isn't chosen yet; the code takes a transcriber interface and nothing is transcribed without one. Transcribed text goes through the same parser and confirmations as typed text.

**Built for Phase 2, choices made within D39-D44** (for review at the checkpoint):
- Retention offers go by email only, since the tenant chooses on a linked page; tenants without email are not assigned to either group. The confirmation letter uses the owner's correction-letter template. Confirming an offer is owner only. Offers close 7 days before the new rent starts and need at least 7 days open. If the new rent has already started, confirming is refused and the owner changes it in their own system.
- A confirmed prepay offer lowers the increase in place; the outgoing `revenue.increase_notice_sent` event is not sent again with the lower rent (no new event type was invented).
- SMS opt-out words unlink the number and do not pause pricing; PAUSE pauses over SMS. Unknown numbers get no SMS reply. Voice notes over 2 minutes are refused.


---

## 10. Phase 3 choices (made by Claude on 7 Dec 2026 with the safest option; for review at the checkpoint)

The owner said to continue without a question round, so each choice below is the most cautious one. Any of them can change.

**D45. Competitor prices come from the owner only.** Typed in, or uploaded as a CSV. Each price keeps who entered it, the source (a web address or a note such as "phone call"), and the date it was seen. Nothing is fetched automatically: that needs a per-site reader and a check of each site's terms, and is left for later, one site at a time. Prices belong to one organization (row-level security) and are never used for another.

**D46. How competitor prices are used.** Each price is matched by the owner to one of their own unit types. Prices seen more than 60 days ago are ignored. In street-rate suggestions they are one more signal, inside the existing weekly limit and band: more than 10% above the median of fresh competitor prices nudges down, more than 10% below nudges up. Rent increases are never changed by them, but an increase that takes a tenant above the cheapest fresh competitor price for that unit type is flagged to the owner beside the approval.

**D47. Collections sends reminders only after the owner approves each batch.** It never adds fees, locks a unit, mentions lien or auction, or contacts anyone but the tenant. Email only. No LLM is involved: wording is a template the owner confirms.

**D48. Payment data comes from the operator's system, never estimated.** Two new lease fields, balance owed and the date it became past due, come from the import or connector. A tenant is only considered when both are present, the balance is above zero, and the site's data is at most two days old. Right before sending, the same checks run again; if anything changed the reminder is cancelled.

**D49. Collections is off until the owner sets the reminder days** (days after the past-due date; no default) **and confirms the wording.** One reminder per day-mark per past-due episode. Excluded tenants and erased tenants are never reminded.

**D50. Real storage-software connectors stay blocked** until vendor API access and documentation are in hand. Nothing is built against guessed APIs.

**Built for Phase 3, choices made within D45-D50** (for review at the checkpoint):
- Competitor prices can be entered or removed by owners and managers; viewers can only see them. A CSV with any bad row saves nothing.
- The competitor nudge is one step (1%) either way, and only counts when the owner has matched prices to that size.
- Collections reminders are decided per lease, and sent as one email per tenant (per letter wording) listing every late unit (changed after the checkpoint at the owner's request). Day marks are counted from the past-due date in the site's own time zone. A reminder rejected or expired for a day mark is not suggested again for that mark; the next mark still comes.
- Reminders stay waiting while everything is paused, and are cancelled if Collections is switched off.
- Collections shares the operator's AI name in chat rather than having its own name.
- The local demo gives tenants marked as behind a balance of one month's rent, past due 2 to 21 days.
