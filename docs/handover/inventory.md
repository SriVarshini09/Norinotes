# Handover: the inventory flywheel

How the job index grows on its own. Source docs: [docs/job-collection.md](../job-collection.md)
(the design and contract), [docs/eval/inventory-run1.md](../eval/inventory-run1.md) (run 1's
numbers). Collect is shared by all users; there is no per-user web search.

## Engine architecture

Collection is a shared, slowly-growing index. A job is never collected per company more than once,
and postings enter the catalog only from a company's own public board:

1. **The board registry** (`companies`, `hint_companies`, `board_candidates` in `packages/db`):
   every polled board is a verified row keyed by job system + tenant token. Names enter as
   `board_candidates` rows from seven licensed seed sources plus registration hints
   (`packages/ingest/src/discovery/sources.ts`), or from a person adding a company in the app.
2. **Verification is the working gate.** `verifyCandidates` (`packages/ingest/src/discovery/verify.ts`)
   reads each due candidate's live public feed once, the same polite read the poller makes, one board
   per host at a time. Only a board whose feed answers cleanly is promoted to `companies` and joins
   the scheduled poll. Hearsay lists convert poorly — run 1 measured 21 of 300 (7%) — and that is the
   pipeline working as designed.
3. **The own poller** (`ingest.poll-board` in `apps/worker`): one connector per ATS
   (`packages/ingest/src/connectors/`), adaptive cadence (about hourly when a board is posting
   lane-matching jobs for some user, otherwise 3–48 h), per-host caps, robots.txt, ETag/304s. New
   jobs fitting an enabled lane of some user go to `understand.job`; the rest stay as a bare "already
   seen" row until they do.
4. **The hint (`hint:`) tier** (`packages/ingest/src/discovery/hints.ts`): partner slug lists and
   free public job APIs contribute company *names only*, never postings. Names are filed once in
   `hint_companies` with per-source attribution end to end
   (`hint_companies.sources` → `board_candidates.sources` → `companies.discovered_via`), deduped
   across feeds, and resolved to boards by a bounded resolver (`probeName`, the same path a typed
   company name takes). A name that answers nothing retires on a day → week → dead-after-five-misses
   clock. Two sources are deliberately off: Remotive (robots.txt disallows `/api/*` for every agent)
   and The Muse (403 with a browser challenge — no challenge is ever solved).
5. **Workable's XML feed** (`hint:workable-board`, `packages/ingest/src/discovery/workable-board.ts`):
   a streaming, memory-bounded read of the ~895 MB customer-wide feed that files one name per company;
   postings are never stored from it. `www.workable.com` 429s rapid repeats, so the reader is
   once-per-run and honours `Retry-After`.
6. **Freshness and storage**: only postings dated in the last 7 days reach a person
   (`MAX_JOB_AGE_HOURS`); rows older than the window are kept without their description
   (run 1: 1,599 B per stored posting, ~1.6 GB per 1M postings, 92.4 MB whole test database).

## Knobs (env vars on the worker)

Defaults off locally; the maintainer turns them on in production.

| Knob | Default | Meaning |
|---|---|---|
| `DISCOVERY_EVERY_MINUTES` | 0 (off) | How often the discovery sweep runs (load candidates, verify due, promote). |
| `DISCOVERY_BATCH` | 30 | Candidates examined per discovery run (`packages/ingest/src/discovery`). Cap with `verifyPerRun`: |
| `VALIDATE_PER_RUN` | 50 | Live-feed verifications per run. This is the dial that costs requests; keep it paced. |
| `HOST_BOARDS_PER_RUN` | 8 | Boards polled per host per run. |
| `HINTS_EVERY_MINUTES` | 0 (off) | How often hint feeds are re-read and due names resolved. |
| `HINTS_RESOLVE_PER_RUN` | 25 | Company names probed per hint run (one at a time). |
| `HINTS_WORKABLE_RESOLVE` | 25 | Workable XML short codes followed per run (0 skips the feed). |

Offline control for a single run: `scripts/discover-boards.mts load [--dry-run]` lists every enabled
source into `board_candidates` (`--sources hint:a,hint:b` narrows it), and
`scripts/eval/inventory-bench.mts` is the benchmarked end-to-end run (throwaway PGlite, production
never touched).

## Run-1 yield (2026-12-03, `docs/eval/inventory-run1.md`)

| Stage | Result |
|---|---|
| Curated registry seeded | 593 boards |
| Candidates loaded in one pass | 32,468 across 9 sources |
| Hint names filed (`hint_companies`) | 475 pending |
| Hint names probed | 4 already in the registry, 10 failed and wait, 0 new boards |
| Candidates verified live (cap 300) | 21 promoted (7%), 265 below the bar, 10 dead, 4 empty |
| Boards polled | 21 → 2,639 postings stored, 58 dated last 24 h |
| Polling throughput | ~850 postings/s aggregate, host gaps included |

Loading 32k candidates is cheap (one polite pass, ~93 s); the expensive part — one live read per
board — is strictly capped per run. First-read semantics: undated postings from a board's first read
are never called fresh, so the dated tail (58/24 h at 21 boards ≈ 2.8/board/day) is what a person's
lanes will actually see; the sweeper trims the rest immediately.

## Expected growth curve

- **Verifier-bound.** At run-1's verified-promote rate, every 100 `VALIDATE_PER_RUN` verifications
  yield ~7 promoted boards, each then polled on the adaptive cadence. Growing the registry means
  growing `VALIDATE_PER_RUN` (requests/day against shared ATS hosts) — the rest of the pipeline is
  free.
- **The name tier compounds slowly by design.** Resolve a big backlog of names you filed (475 at run 1
  plus the ~2,490 the Workable feed filed in its smoke run) at 25/run: expect a trickle of new boards
  from it, each verified before anything enters the catalog. A hint feed repeating dead names cannot
  keep them alive; that is the five-miss clock.
- **Fill per board varies by system** (run 1: ~2.8 dated postings/board/day on a mixed sample) — do
  not extrapolate linearly across systems; Greenhouse/Lever boards post more than careers-site ones.

## What raising the caps involves

1. **Raise `--verify-limit` first** (the bench flag), then `VALIDATE_PER_RUN` on the worker — watch a
   host that answers 429/503 back off on its own for the rest of the run (by design).
2. **Keep ≥ 1-day spacing on `hint:workable-board`**: the ~895 MB feed read is rate-limited by
   Workable; one fetch per run and honouring `Retry-After` is the rule.
3. **Scale `HINTS_RESOLVE_PER_RUN` before widening `DISCOVERY_BATCH`**: the resolver shares the
   single-company probe path and its request pacing; widening the batch is the last dial.
4. Storage and the sandbox hold: the sweeper (72 h+ rows lose their description) keeps the pool at
   ~1.6 GB per 1M stored postings; verify that still holds when the registry is an order of
   magnitude larger.
5. Every posting still flows only through a verified board's own feed — nothing a hint says or a
   partner list claims ever short-circuits verification. Keep that invariant when adding sources.
