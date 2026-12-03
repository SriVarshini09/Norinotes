# Flywheel benchmark, run1: the maybe pass (L1) and the fit-tuned render loop (L2)

Generated 2026-12-03T19:00:54.241Z by scripts/eval/flywheel-bench.mts from the hand-labelled fixtures
(packages/match/src/benchmark/fixtures.ts: 22 postings, 88 pairs) and the calibration set (106 postings,
358 pairs). Raw scores: scripts/eval/results/flywheel-run1.json. This run cost $0.009
(embeddings only).

## L1: the maybe pass — what the second look re-admits

Lane floor: calibrated 0.6. Every pair under it was re-scored once with the maybe pass's softeners
(`tenureGraceYears: 1` — a must-have that states its own minimum stops capping when the person's dated roles come
within a year of that bar on trace evidence; `seniorityLevelGrace` — one level up reads in-band). Nothing the first
pass admitted changed; the apply gate reads the same floor as before.

Maybe-floor sweep over the dropped pairs:

| set | dropped | admitted@0.3 | strong | plausible | weak | irrelevant | P(strong) | P(strong or plausible) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| hand set | 69 | 17 | 5 | 9 | 3 | 0 | 0.294 | 0.824 |
| calibration | 233 | 80 | 15 | 55 | 10 | 0 | 0.188 | 0.875 |
| hand set | 69 | 17 | 5 | 9 | 3 | 0 | 0.294 | 0.824 |
| calibration | 233 | 74 | 12 | 53 | 9 | 0 | 0.162 | 0.878 |
| hand set | 69 | 13 | 4 | 6 | 3 | 0 | 0.308 | 0.769 |
| calibration | 233 | 67 | 12 | 46 | 9 | 0 | 0.179 | 0.866 |

At the shipped floor (0.3): the hand set's 69 dropped pairs give
17 maybes (5 strong, 9 plausible,
3 weak, 0 irrelevant); the calibration set 80
of 233 (15 / 55 / 10 /
0). The hand set has 5 below-floor strongs and the second
look returns 5 of them; the calibration set's 20 return
15. So the queue's recall of dropped strongs is high while P(strong or plausible) among its
admissions sits at 82% (hand) and 88% (calibration) - a review queue, not an auto-send list. The
irrelevant leak is 0 pairs across both sets: a softener only
moves a requirement the person already shows trace evidence for, so a pair showing nothing still scores nothing. The
weak leak (13) is the honest cost: those rows cost the person one look.

Softener activity: tenure lift fired on 10 hand pairs and
144 calibration pairs; the seniority grace on
22 hand pairs and 41 calibration pairs.

## L2: the fit-tuned render loop on the hand set

Baseline = the score of the plain profile (the input the shortlist scored). Render = the loop's final render scored by
the production scorer exactly as the worker wires it (render points re-embedded, requirement vectors shared, the
profile-level similarity and the whole profile's own years kept). Tailoring may only move the page's emphasis; the
provenance lint audits every final render.

| class | n | plain -> render calibrated (median) | above floor plain | above floor render | crossed |
|---|--:|--:|--:|--:|--:|
| strong | 22 | 0.826 -> 0.832 | 17 | 18 | 2 |
| plausible | 22 | 0.277 -> 0.268 | 2 | 3 | 1 |
| weak | 22 | 0.067 -> 0.066 | 0 | 0 | 0 |
| irrelevant | 22 | 0.025 -> 0.025 | 0 | 0 | 0 |

Borderline strongs (below the floor, lifted to it): 2 of
5. Weaks and irrelevants crossing the floor by
tailoring: 0 (target 0).
Renders that got worse were kept as the plain selection (the loop keeps emphasis only when it scored higher).

Provenance lint: 0 of 88 renders carried any
failure, 0 issues total
(sections: none).
The manual honesty audit reads the rendered samples below against their fixture sources: every line is a career-point
line or header of the candidate, nothing else appears.

## Honesty-audit samples (rendered experience sections)

**fb-002-strong (strong)**

```
Senior Full Stack Engineer at Kelpwire Media
  - Own and debug a large fast-moving codebase: a 240k-line TypeScript monorepo and its Node.js services.
  - Started the team's design-note habit; every release note since 2022 carries my edits, and the checkout error budget has stayed green for six quarters.
```

**fb-006-strong (strong)**

```
Account Executive, Expansion at Slate Industrial Software
  - Carry a 1.1M dollar expansion quota over 45 plants; 116 and 112 percent of plan the last two renewals. I run the cycle from demo through close with VP-level buyers and keep everything in Salesforce.

Account Executive at Meridian Ticketing
  - Mid-market AE: 8 new logos, 96 to 103 percent attainment across three years.
```

**fb-007-strong (strong)**

```
Site Reliability Engineer at Appleville Commerce
  - Own the order-path error budget for 1,200 storefront instances: capacity plans, the Prometheus/Grafana alert catalogue, and the postmortem habit that took pager load from 60 to 14 a month. Kubernetes at 900 nodes.

DevOps Engineer at Cartwheel Delivery
  - Built the CI/CD estate and the first Kubernetes clusters; wrote the on-call escalation tree still in use.
```
