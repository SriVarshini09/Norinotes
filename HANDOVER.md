# Norinote handover

A guide for a new engineer (or a new AI coding agent) taking over development. The repo rules
(Architecture map, package conventions, how to change things, hard rules) stay in
[ARCHITECTURE.md](ARCHITECTURE.md) and [docs/building.md](docs/building.md); this file adds project
state, current focus, and the decisions that are already made. Read [ARCHITECTURE.md](ARCHITECTURE.md)
before any change that crosses packages.

## The product in one paragraph

Norinote is a personal job agent: it reads fresh jobs from company job boards on public ATS feeds
(Greenhouse, Lever, Ashby, Workday, Workable, Rippling, and companies' own careers pages), reads each
posting once into a structured spec, ranks them against each person's career graph, shows a short daily
shortlist, and fills in the application forms the person approves with a Playwright browser pool —
honestly: never an invented fact, never a solved captcha, never a created account. Every application
outcome (reply, interview, rejection) feeds back into matching. The product thesis is fewer, fresher,
honest applications on employers' own boards, measured by interviews — not volume.

## Architecture map

Npm workspaces, TypeScript ESM, Node 22+, vitest, zod 4. Schema and queue details are in
[ARCHITECTURE.md](ARCHITECTURE.md#data-model-packagesdb).

| Piece | What it does | Details |
|---|---|---|
| `apps/api` | Hono HTTP API, port 4000. Auth, profile, graph, jobs, shortlist, applications, outcomes, inbox, Telegram channels, agent status. Runs migrations on start. | [docs/api-contract.md](docs/api-contract.md) |
| `apps/worker` | Background runtime: pg-boss consumers for the queue jobs in [ARCHITECTURE.md](ARCHITECTURE.md#queues-packagesqueue-pg-boss) (`ingest.poll-board`, `understand.job`, `match.new-jobs`, `match.user`, `prepare.application`, `apply.run`, `apply.finish`, `inbox.receive`, plus discovery/hints/inventory sweeps). The adaptive poller, hint resolver and board discovery live here. | [docs/job-collection.md](docs/job-collection.md) |
| `apps/landing` | The only frontend (Next.js): landing, sign-in, onboarding, dashboard (`/overview`, `/jobs`, `/applications`, `/inbox`, `/graph`, `/settings`), Nori chat page, legal pages. Deployed to Vercel at norinote.xyz. | [docs/ui-plan.md](docs/ui-plan.md) |
| `packages/db` | Drizzle schema, migrations (Postgres 17 + pgvector), client. PGlite (with the vector extension) for local runs and tests. | `packages/db/migrations/` |
| `packages/queue` | pg-boss wrapper: typed job names, enqueue, work, schedules; in-memory adapter for tests. | |
| `packages/ai` | Model routing (small model by default, large only where named), prompt caching, structured output, embeddings, per-user daily token budget, usage accounting. No key = rule-based fallbacks everywhere. | |
| `packages/ingest` | One connector per job system (never per company), polite HTTP (robots.txt, Crawl-delay, ETag), the shared board registry, blocklist, normalisation, dedupe, closing jobs that leave a feed; board discovery and registry hints (`discovery/`). | [docs/job-collection.md](docs/job-collection.md) |
| `packages/graph` | Resume to career graph: parse, career points (skills, depth, recency, scope, impact), embed. | |
| `packages/match` | Job spec extraction, shortlist (SQL lane filter → vector rank fused with BM25 → detailed fit → floor), gates (citizenship, clearance, years, location, sponsorship), the apply decision, the maybe queue, skip feedback, ghost-job flag, outcome learning. | [docs/matching.md](docs/matching.md) |
| `packages/tailor` | One-page resume per job: evidence index, deterministic selection, one gated large-model rewrite, critique rounds, provenance lint, fit-tuned render loop. | [docs/tailoring.md](docs/tailoring.md) |
| `packages/answers` | Answer bank: profile defaults plus previously given answers, matched by meaning; batches new questions into at most one small-model call; the drafting format for story questions is part of the honesty rules below and in the repo rules. | |
| `packages/apply` | Application state machine ([docs/state-machines.md](docs/state-machines.md)), per-system Playwright drivers, warm browser pool, receipts, still-open check. | [docs/applying.md](docs/applying.md) |
| `packages/inbox` | Owned inbound email: provider adapters, webhook HMAC check, rules-first classification, application linking, verification codes, employer replies, forwarding, retention. | [docs/inbox.md](docs/inbox.md) |
| `packages/telegram` | Telegram channel: typed Bot API client, per-chat send queue with 429 backoff, signed buttons, daily shortlist, quiet hours. | [docs/telegram.md](docs/telegram.md) |
| `packages/shared` | Types and zod contracts shared by api, worker and landing. | |

`apps/web` (the old dashboard) was deleted in PR #58; nothing points at it. `nori-pet/` at the repo
root is a framework-free 3D companion used by the frontend.

## Current focus (December 2026, in priority order)

Ownership here means the thread/feature that owns it; the repo's issue tracker is Capy-side (PRE-*)
because the repository is public. These are the three things in flight — a new maintainer picks them up
first.

1. **Inventory growth (P1).** Nori's own fleet-scale public-ATS poller is live in the collection path
   (PR #108): the registry grows through discovery candidates verified live against each board's own
   feed, plus the `hint:` name tier (partner slug lists, free public job APIs, Workable's XML feed).
   The dial knobs are the `HINTS_*` / discovery env vars
   (see [docs/handover/inventory.md](docs/handover/inventory.md)). Run 1's yield and the growth
   curve are in [docs/eval/inventory-run1.md](docs/eval/inventory-run1.md) — use
   [docs/handover/inventory.md](docs/handover/inventory.md) as the entry point.
2. **Apply fill-success-rate on real batches (P2).** The form-filling pipeline has good benchmarks on
   saved fixtures and live dry runs (Greenhouse, Lever, Ashby, Workday, careers-site —
   [docs/eval/apply-run1.md](docs/eval/apply-run1.md)), but the expected next step is a fill-success
   rate measured on **real batches** from production: instrument each pipeline step's drop-off
   (prepare → form read → per-shot fill attempt → validation pass → submit → employer confirmation),
   using the `run_events` rows every apply already writes. `scripts/pipeline-health.mts` is the
   shape to follow for a read-only health view; the per-step timings land in `run_events`
   (`packages/apply`).
3. **Outcome learning on real data (P3).** The outcome engine shipped (PRs #106, #107): the wide
   funnel/maybe queue, the fit-tuned render loop, the event ledger, conversion segments and
   beta-binomial posteriors. The mail path runs on the owned inbox (forwarded replies — PR #112), and
   the person-facing card is "Connect my replies" on the Inbox page. What should appear in the first
   week of real data and how to read it is in
   [docs/handover/mail-and-outcomes.md](docs/handover/mail-and-outcomes.md).

## Deferred-but-decided work

These have design decisions recorded; they wait rather than need thinking.

- **Tenure-family phrase musts (fb-002, fb-007, fb-013).** The last scorer gap after the Phase-2 fix
  (PR #105): must-haves that state their own minimum tenure ("6+ years in …") through the phrase/anchor
  path the evidence layer sizes incorrectly. Candidate design (Phase 3): years-aware phrase treatment;
  see [docs/handover/scoring.md](docs/handover/scoring.md). The maybe-queue softener
  (`packages/match/src/maybe.ts`) already covers production behaviour for these rows, so this is a
  scoring-accuracy fix, not a gating one.
- **Workday fill (the desktop route is parked — a Tauri companion app was the idea; the in-product
  route is built).** The Workday driver works end to end ([docs/eval/workday-run1.md](docs/eval/workday-run1.md)):
  it walks the tenant wizard and parks as `ready_to_finish` at a sign-in wall so the person signs in
  themselves in the live view — Nori never creates an account or stores a password. What is blocking
  is egress, not code: from a datacenter IP, 8 of 10 tested tenants show a bot check before the wizard
  opens, which correctly parks. The owner's call on next steps (Tauri desktop route vs. production
  egress) is open — see the decisions table.
- **Firecrawl trial (deferred by the owner, design recorded).** Agreed use case: careers-page
  discovery accelerator only — JS-rendered listing pages on person-added/registry-verified companies,
  robots.txt on, pages-per-site cap, never for connector ATS systems or the banned sites; measured as
  a bounded before/after yield trial (baseline 14 postings/150 sites). The owner holds Firecrawl
  credits.
  Design note lives in the owner's project notes; record it in `docs/` when the trial lands.
- **Treg (paid aggregator) trial.** A stub source (`aggregator:treg`) exists in
  `packages/ingest/src/discovery/sources.ts` and stays off without `TREG_API_KEY`; the owner decides
  if/when a paid source trial happens. The free-discovery-first decision (NORI-14) stands until judged
  on those numbers.
- **Career-graph build sequence.** Planned sequence (design from the skill-ontology and consented-data
  research): (1) the edge table (typed `part_of`/`exercised_in`/`evidence_for`, provenance mandatory)
  on top of the ESCO/O*NET vocabulary ids NORI-33 imported; (2) TechWolf's licence-clean ESCO eval
  fixtures for offline linking measurement; (3) per-source consented ingestion (JSON-LD profiles,
  GitHub read, ORCID, uploaded data exports) behind toggles; (4) an enrichment conversation; (5)
  living-graph weighting from outcomes. No graph database: Postgres edge table + recursive CTEs.

## How to run

```
npm install
npx playwright install chromium   # once: form drivers + resume PDF renders
cp .env.example .env              # optional; everything runs without it
npm run dev                       # API on :4000 and the worker together
npm run dev --workspace @norinote/landing   # site and dashboard on :3400
```

- No `DATABASE_URL` → an embedded PGlite database under `./data/pglite` and an in-memory queue. Never
  point a development machine at a production database.
- No `OPENAI_API_KEY` → AI is off with rule-based parsing fallbacks everywhere; expected and safe.
- Real form submission is off unless `ALLOW_REAL_SUBMIT=true`. The dev default is a dry run.
- Gate before a PR: `node scripts/gate.mjs --only typecheck,tests,lint` (typecheck + unit tests on
  PGlite + lint). Add or update a test with every behaviour change.
- Schema change: edit `packages/db/src/schema.ts`, `npm run db:generate`, commit the generated
  migration.

Per-benchmark scripts live in `scripts/eval/*` and their committed results in
`scripts/eval/results/*.json`; each run's writeup is `docs/eval/<name>.md`. The ones the current work
uses: `inventory-bench.mts` (registry growth), `fit-benchmark.mts` and `calibration-*.mts` (scoring),
`flywheel-bench.mts` (maybe queue + render loop), `replies-bench.mts` (mail path), `apply.mts` /
`apply-fixtures.mts` (form filling), `rank-vector-bench.mts` (profile vector). Measurement scripts
that read a real database: `pipeline-health.mts`, `outcomes-report.mts`.

## Deploy (the maintainer's job)

Fly hosts the API and the worker (sjc); Vercel auto-deploys `apps/landing` on push to the default
branch; Postgres + pgvector and file storage are Supabase. Full runbook: [docs/deploy.md](docs/deploy.md).

```
fly deploy -c fly.api.toml     # Dockerfile target api; runs migrations automatically at start
fly deploy -c fly.worker.toml  # Dockerfile target worker, after the API is up
```

- Migrations are chained (current: 0024) and play automatically when the API starts — deploy the API
  first, then the worker.
- Secrets live in Fly (`fly secrets set NAME=value -a <app>`), never in the toml files, `.env.*`, or
  the repository. Which names exist (never the values): on both apps `DATABASE_URL`,
  `SESSION_SECRET`, `OPENAI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`,
  `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; on the API additionally
  `RESEND_API_KEY`, `INBOUND_WEBHOOK_SECRET`, `BRANDFETCH_CLIENT_ID`.
- Engine scope lives in the toml `[env]`: `ENGINE_ATS` and `BATCH_ATS` are currently
  `"greenhouse"` on both apps; turning on more systems is written down in
  [docs/job-collection.md](docs/job-collection.md#turning-lever-on-in-production).
- `ALLOW_REAL_SUBMIT = "true"` is set on the worker in production deliberately (since 2026-11-07) —
  an application is only sent after the person approves it. See the safety rules below.
- The production `OPENAI_API_KEY` was rotated 2026-12-03 and is current (job understanding runs on
  the real model). Standing caveat: `GET /api/health/ai` reports over a trailing one-hour window, so
  it can read `ok: false` for up to an hour after a key change without being broken. A key fix is
  `fly secrets set OPENAI_API_KEY=…` on both apps.

## Safety and product rules (the project's constitution)

These are the owner's decisions, recorded in the repo rules; they are non-negotiable and survive
any tooling migration:

- **No invented content.** Never invent resume content or form answers. Story questions may be drafted
  from the person's own career points only (every sentence about the person must quote one); factual
  questions come only from the person's own data or answer bank, otherwise the application parks as
  `needs_user`. The provenance lint (`validateContent` in `packages/tailor/src/validate.ts`) enforces
  bullet-level provenance on every prepared resume.
- **Fact questions answered only from the person's own data.** Legal, EEO, salary, visa and
  "do you have X" questions are never drafted.
- **Never solve captchas**, never evade bot checks, no stealth tooling. The form parks as
  `ready_to_finish`/`needs_user` and the person acts in the live view.
- **Never create accounts, never store passwords.** Sign-in walls go to the person; Nori continues
  filling after they finish.
- **The person acts in live view** for anything that needs them: captchas, sign-ins, one-step-left
  finishes. Applications are sent only after the person (or their approved decision path) approves.
- **Never scrape LinkedIn, Indeed or Glassdoor**, and respect robots.txt everywhere in ingest,
  discovery, careers-site reads and the still-open check.
- **`ALLOW_REAL_SUBMIT=true` only deliberately in production runs**, set per environment in the toml;
  tests and evals dry-run.
- **The repository is public:** no personal data in code, tests, fixtures, PR text or commit
  messages; no GitHub issues; keys only in env vars.
- **Notifications go out via Telegram only** (account emails go through Resend for verification and
  reset; product notifications such as the daily shortlist, questions and events are Telegram-only).
- AI spend stays behind the budget in `packages/ai`: target under 2 cents per application on a known
  form, up to about 10 cents on a form never seen before.
- A change to a state machine updates [docs/state-machines.md](docs/state-machines.md) in the same PR
  (a pinning test fails the build when they drift); a dashboard-visible API change updates
  [docs/api-contract.md](docs/api-contract.md) the same way.

## Open decisions (owner's to make)

| Decision | State |
|---|---|
| Frontend ownership | The frontend is being rebuilt by the owner's collaborator (design-first; the crew's Paper redesign was explicitly discarded in favour of a from-scratch rebuild). Ownership of the build vs. review split is not finalised; the crew reviews. |
| Production design decisions | After the discarded redesign, visual decisions for the live dashboard wait on the new design (see [docs/ui-plan.md](docs/ui-plan.md) for the current plan). |
| Tauri desktop for Workday | The desktop route for beating Workday's datacenter-egress bot checks is parked; the in-product sign-in-yourself path is built. Owner decides whether the desktop route happens. |
| Treg / Firecrawl trials | Both parked by the owner; designs recorded (above). Firecrawl has credits and an agreed use-case, still deferred. |
| Tenure phrase scope (scoring Phase 3) | Fix scope for fb-002/007/013 not started; see [docs/handover/scoring.md](docs/handover/scoring.md). |
| OJCP client | The Open Job Context Protocol client (spec + registry reading, no dependency; an authorized apply path) was recommended and is parked: build now vs. wait for live registry providers. |
