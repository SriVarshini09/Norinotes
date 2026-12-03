# Rank-stage vector comparison, run1: the two profile arms on the labelled set

Generated 2026-12-03T07:08:06.579Z. Same labelled pairs as fit-benchmark-run1 (the hand-labelled fixture set in packages/match/src/benchmark/fixtures.ts plus the calibration set), but scored only on the vector rank stage: each posting's candidates are ordered by their cosine to the job embedding, once with graph's profile embedding as the dense arm (full) and once with match's recent-weighted, lane-tilted rank vector (recent). Embeddings only, 6030 texts, spend $0.008. Pairs with a null arm (no embedded points) are skipped; 406/406 pairs had both arms.

The detailed fit is untouched by the two-vector change and reads the full vector's cosine in both arms here, so this page is the whole measured effect: which postings the rank stage surfaces, not the fit number.

### Full vector (the single mean-vector baseline, what ships today)

Pairwise ordering accuracy across all labelled pairs inside one posting: 96.4% over 450 pairs (0 tied cosines).
Strong candidate ranked above the weaker-labelled one: 97.5% (271/278) of 278 strong-vs-other pairs.

| label pair | pairs | better above |
|---|--:|--:|
| strong>plausible | 128 | 94.5% (121/128) |
| strong>weak | 128 | 100.0% (128/128) |
| plausible>weak | 128 | 97.7% (125/128) |
| strong>irrelevant | 22 | 100.0% (22/22) |
| plausible>irrelevant | 22 | 100.0% (22/22) |
| weak>irrelevant | 22 | 72.7% (16/22) |

### Recent-weighted rank vector (the two-vector change)

Pairwise ordering accuracy across all labelled pairs inside one posting: 94.0% over 450 pairs (0 tied cosines).
Strong candidate ranked above the weaker-labelled one: 94.6% (263/278) of 278 strong-vs-other pairs.

| label pair | pairs | better above |
|---|--:|--:|
| strong>plausible | 128 | 88.3% (113/128) |
| strong>weak | 128 | 100.0% (128/128) |
| plausible>weak | 128 | 94.5% (121/128) |
| strong>irrelevant | 22 | 100.0% (22/22) |
| plausible>irrelevant | 22 | 100.0% (22/22) |
| weak>irrelevant | 22 | 77.3% (17/22) |

## Read

- The two arms differ only in the candidate side: same job vectors, same labels. A delta of zero means the recent vector buys nothing on labelled data of this shape and the default should stay off; a usable gain (a point or more of ordering accuracy, consistently across both sets) is the adoption evidence PRE-67 asks for.
- n is small: 406 pairs over 128 postings, 3-4 candidates each. Treat differences under about a point as noise (binomial sd on 450 pairs is about 2.4 points).
- The recent vector's recency tilt can only matter where it moves a*cos apart: fixtures with long careers and sharper recency skew would move it more, and the production check is the shortlist's real top-200, not this page alone.

## Sensitivity sweep (labelled; read as "why", not "pick the best")

Same embedded vectors, every recency-half-life x lane-boost setting for the recent arm, 16 settings (numbers in scripts/eval/results/rank-vector-sweep.json; run with `--sweep`):

| half-life (years) | lane boost 0 | 0.75 | 1.5 (shipped constants) | 3 |
|---|--:|--:|--:|--:|
| 1.5 | 93.1% | 92.9% | 92.9% | 93.8% |
| 2 | 93.8% | 94.0% | 94.0% | 94.2% |
| 3 | 94.7% | 95.3% | 95.3% | 95.3% |
| 5 | 95.1% | 95.6% | 95.8% | 96.2% |

## Decision (PRE-67)

**Not adopted.** Every tested recency/lane setting of the second vector orders the labelled pairs worse than the single mean vector the rank stage already uses; the best cell (half-life 5, boost 3 - the existing weighting plus a lane tilt) is still below the baseline. There is no measured gain to adopt at any setting in the sweep, so the rank stage keeps graph's profile embedding and this branch ships measurement only, no behaviour change.

Caveat kept honest: the benchmark's person axis is narrow - each posting's candidates are synthetic personas with mostly recent, similar-length careers, so a recency tilt has little to separate there. This is "no gain on our labelled data", not "recency can never help". If a real-person run (the calibration on Prem's actual resume, PRE-63) produces long, dated careers, rerun this comparison before reconsidering - the rank-arm wiring (`rankSimilarity`, config constants) is preserved on branch `capy/two-vector-recency` (PR #101, closed).
