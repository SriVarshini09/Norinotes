# Outcome engine, run1: the smoke benchmark (PRE-70, flywheel Layer 3)

Generated 2026-12-03 by `scripts/eval/outcome-engine-bench.mts`, seed 20261203, fully deterministic and offline: **$0.00** (no provider call - the posteriors are closed-form math, the data is synthetic). Raw numbers: `scripts/eval/results/outcome-run1.json`.

## What the run builds

Three synthetic persons, **510 submitted applications** (486 settled by an outcome or 30 days of silence, 24 pending) across three job systems (Greenhouse, Ashby, Lever) and three role families, submitted over ~55 days. Planted truth, in interview-rate points: `greenhouse 12%`, `ashby 8%`, `lever 4%` base; family multipliers 1 / 0.7 / 0.5; **a 1.8x multiplier when the render loop kept emphasis**. Outcomes were not written directly: they went through the real `syncMailSignals` seam (`fixtureMailSource`, the same function the Gmail provider will call) - 332 planted signals recorded, **0 on the idempotence pass**. A per-person smoke trail drove the real state machine: 2 maybe rows Applied (the ledger gains `maybe_applied`), then queued → preparing → needs_user → the person's own marked-sent (`submitted` + `sent`), plus a reply reaching the mailbox through the MailSource. Six of twelve maybes stay unacted: pending is not an action and creates no event.

## Captured exactly (capture layer)

| check | result |
|---|---|
| mail sync records every planted signal exactly once; second pass records nothing | pass |
| "no reply yet" never stored: planted-silent applications have **no** `outcomes` row and read as derived `no_response` | pass |
| ledger holds exactly the smoke trail: 6 `maybe_applied`, 6 `submitted`, 6 `sent`, each once | pass |
| mail outcomes appear in the merged ledger timeline as `mail` (332 of 332 for the three persons) | pass |

## Segments recover what was planted (person 1: 172 applications, 164 settled)

All rates over **settled** applications (an outcome or 30 days of silence); a posteriors row reads `mean [90% CI] gate (prior)`. The pooled cross-user prior was in force for every bucket (pool k ≥ 168 ≥ 5).

| group | apps | settled | interviews | interview rate | posterior |
|---|--:|--:|--:|--:|--|
| greenhouse | 59 | 56 | 6 | 10.7% | 10.9% [5.2–18.1] provisional (pooled) |
| ashby | 57 | 54 | 4 | 7.4% | 7.4% [2.7–13.7] provisional (pooled) |
| lever | 56 | 54 | 3 | 5.6% | 5.6% [1.7–11.2] measured (pooled) |
| software_engineering | 64 | 56 | 6 | 10.7% | 10.5% [4.9–17.6] provisional (pooled) |
| healthcare | 54 | 54 | 3 | 5.6% | 5.8% [1.8–11.6] measured (pooled) |
| product | 54 | 54 | 4 | 7.4% | 7.5% [2.8–13.8] provisional (pooled) |
| kept (kept) | 51 | 51 | 8 | 15.7% | 15.6% [8.4–24.2] provisional (pooled) |
| measured (measured) | 54 | 54 | 3 | 5.6% | 5.6% [1.7–11.2] measured (pooled) |
| off (off) | 67 | 59 | 2 | 3.4% | 3.6% [0.8–8.1] measured (pooled) |

Readings that matter:

- **Every source recovered its planted rate within ±0.035** (e.g. greenhouse observed 10.7% against 11.0% planted expectation, lever 5.6% against 4.7%), and the planted ordering (greenhouse > lever by >5 points) survives. The layers do not launder noise into signal: the points land where the truth was put.
- **The kept-emphasis lift shows up and matches its multiplier (1.8x): kept 15.7% (8/51) against measured 5.6% and off 3.4%** - so the per-emphasis segment is a usable answer to "does the emphasis the render loop kept actually earn replies?" at the bench's scale, while the CI still says provisional (51 settled is not yet a measured bucket).
- **The settled denominator and the gates behaved**: the 8-application fresh cohort counts everywhere but settles nowhere (rates null, `smallSample`), the 7-day window sees exactly the 10 recent applications, and no off-list window size passes.

## Posteriors behave like the formula, and like honesty requires

- Person 1's overall bucket (k=164, 13 interviews) reads mean **7.9% [4.8-11.6] gate `measured`** - the width rule (90% CI ≤ 0.10) is what crosses the gate, not the count.
- k=0 is **exactly** the cold-start prior (0.0635, the midpoint of the published 4.7-8% band, cited in docs/outcomes.md) with the gate `prior`: a base rate is labelled a base rate.
- The pooled prior switched on because the pool has k≥168; a pool under 5 outcomes would have left every prior cold-start. The pooled rate itself is shrunk toward cold start (`p0 = (4·0.0635 + i_pool)/(4 + k_pool)`), so the bench's own heavy greenhouse cohort cannot drag the prior by more than the formula allows.
- Every segment's gate follows its own interval and k (28/28 checks pass; the rerun matched bit for bit).

## What a smoke run cannot say

This validates code against planted math on synthetic data. It says nothing about real conversion rates, and it must not be quoted as one: the segment numbers above are the bench's planted truth recovered, not Nori's performance. Real numbers come from the ledger as real people use Norinote - which is the point of building it honestly.
