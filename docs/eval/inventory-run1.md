# Inventory run 1: the own feed poller's first bounded run

2026-12-03, a single run of `scripts/eval/inventory-bench.mts` on a throwaway PGlite database (production never
touched), all eight hint sources plus the standing seed lists loaded, then 300 candidates verified against their live
public feeds, then the 21 boards that verification promoted read once with the real poller. No model key, nothing
submitted, our User-Agent with robots.txt and per-host gaps everywhere.

## What was measured

| Stage | Result |
|---|---|
| Curated registry seeded | 593 boards |
| Candidates loaded in one pass | 32,468 new `board_candidates` rows across 9 sources (below) |
| Hint names filed (`hint_companies`) | 475 pending (Remotive off, see below; workable feed rate limited this run) |
| Hint names probed in the run (cap 20) | 4 resolved as already in the registry, 10 failed and wait, 0 found new boards |
| Candidates verified live (cap 300) | 21 promoted, 265 scored below the bar (`low_value`), 10 `dead`, 4 `empty` |
| Boards polled | 21, all 2,639 postings stored as new on first read |
| Freshness of the pool after polling | 0-24h: 58 postings · 24-72h: 160 · 3-7d: 62 · older (undated, first-read): 2,359 |
| Postings dated in the last 24 h | 58 across 21 boards (~2.8/board/day) |
| Polling throughput | 2,639 postings read and stored in 3.1 s of wall time (~850/s aggregate reading, host gaps included) |
| Storage | 92.4 MB whole database; `jobs` 4.2 MB for 2,639 rows (1,599 B/row); ~1.6 GB per 1M stored postings |

## Per-source seeding numbers

| Source | Listed | Added as candidates | Names filed |
|---|---|---|---|
| registry (curated) | 593 | 593 (already live → `promoted`, not re-verified for 30 days) | – |
| seed:open-ats-feed | 18,162 | 10,776 | – |
| seed:open-jobs | 17,542 | 8,342 | – |
| seed:ats-scrapers | 21,238 | 6,267 | – |
| hint:job-board-aggregator | 15,848 | 6,043 | – |
| seed:ats-company-slugs | 840 | 138 | – |
| seed:ats-directory | 1,241 | 241 | – |
| seed:career-ops | 66 | 66 (careers sites) | – |
| hint:hn-whoishiring | 25 boards from links | 2 | 191 |
| hint:arbeitnow | 0 | 0 | 147 |
| hint:remoteok | 1 | 0 | 70 |
| hint:jobicy | 0 | 0 | 48 |
| hint:weworkremotely | 0 | 0 | 19 |
| hint:workable-board | 0 | 0 | – (this run fetch got a 429; the first smoke run read the whole feed and filed 2,490 names — the feed is ~895 MB and www.workable.com rate limits rapid repeats) |
| hint:remotive | off | – | – (their robots.txt disallows `/api/*` for every agent; checked 2026-12-03) |
| hint:muse | off | – | – (403 with a browser challenge; no challenge solving, so the source waits) |

## What the numbers say about the design

- **Verification is the working gate.** Only 21 of 300 candidate slugs scored at or above the promotion bar in a live
  read — 7% in this sample. The aggregator's Greenhouse slug list is representative of that: every entry is hearsay,
  and the live read decides. Nothing entered the catalog without its own clean feed read.
- **Registry growth is cheap to run.** Loading 32k candidates cost one polite download pass (~93 s) and 12 MB of
  `board_candidates`; the expensive part (a live read each) is strictly capped per run and paced per host.
- **The name feeds produce no postings by construction** — postings exist only after a name resolves to a board whose
  own feed verifies and the poller reads it. The 475 names filed this run are future registry growth, not catalog
  content.
- **First-read semantics show up in the histogram**: 2,359 "older" postings is the expected undated-population of
  first reads (the poller refuses to call a job on a board's first read fresh), and the sweeper trimmed 2,425 of them
  immediately (nothing references them). The dated tail (0-24h: 58) is what a person's lanes will see next.
- **Storage story holds**: postings that are not fresh are stored without their description (1.6 KB per stored row
  average in this run) and the 72 h+ sweep keeps the pool trim; a projected 1M-posting pool is on the order of a few
  GB, dominated by descriptions of the jobs actually shown.

## The flywheel going forward

Cadence lives with the worker (`HINTS_EVERY_MINUTES` for the hint feeds and name resolution, `DISCOVERY_EVERY_MINUTES`
for verification and promotion, the standing scheduler for the polls). With the caps scaled up, the expected steady
state per hour is: new hint names filed from seven free public APIs → a bounded probe pass → verified candidates →
promoted boards → their feeds polled on the adaptive cadence. Next runs should grow `--verify-limit` first (the
promotion rate gains more total boards per run than anything else) and check www.workable.com's 429 after a longer
spacing (their feed is one request; the current reader respects `Retry-After` through the shared polite layer).
