# Fit calibration run 1: where the raw fit scale actually sits

Generated 2026-12-03T03:36:58.961Z from scripts/eval/fixtures/calibration.json (106 postings, 318 labelled pairs), scored through the real pipeline: real spec v1, live embeddings, `scoreFit` exactly as the shortlist calls it. Labels are constructive (strong / plausible / weak by the posting's own must-haves; see the builder). Raw scores: scripts/eval/results/calibration-scores.json.

## Score distribution per label class

| group | n | label | min | p25 | median | p75 | max | mean | below 0.6 | at/above 0.6 |
|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|
| all | 106 | strong | 0.035 | 0.635 | 0.724 | 0.805 | 0.954 | 0.682 | 23 (22%) | 83 |
| all | 106 | plausible | 0.021 | 0.356 | 0.440 | 0.683 | 0.942 | 0.501 | 70 (66%) | 36 |
| all | 106 | weak | 0.002 | 0.042 | 0.178 | 0.348 | 0.666 | 0.200 | 105 (99%) | 1 |

The lane floor is 0.6. Of the strong candidates 23 of 106 (22%) score below it; of the weak candidates 1 score at or above it. A raw score of 0.6 therefore does not mean "a plausible candidate": the classes overlap on the raw scale, which is what the calibration map (PR 3) re-anchors.

## Per function family

| group | n | label | min | p25 | median | p75 | max | mean | below 0.6 | at/above 0.6 |
|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|
| backend engineering (78) | 26 | strong | 0.224 | 0.420 | 0.633 | 0.720 | 0.891 | 0.583 | 11 (42%) | 15 |
| backend engineering (78) | 26 | plausible | 0.207 | 0.296 | 0.397 | 0.527 | 0.743 | 0.436 | 20 (77%) | 6 |
| backend engineering (78) | 26 | weak | 0.015 | 0.135 | 0.210 | 0.328 | 0.474 | 0.217 | 26 (100%) | 0 |
| sales (60) | 20 | strong | 0.357 | 0.729 | 0.783 | 0.860 | 0.939 | 0.774 | 1 (5%) | 19 |
| sales (60) | 20 | plausible | 0.293 | 0.370 | 0.508 | 0.663 | 0.858 | 0.520 | 13 (65%) | 7 |
| sales (60) | 20 | weak | 0.008 | 0.019 | 0.071 | 0.360 | 0.559 | 0.174 | 20 (100%) | 0 |
| product management (48) | 16 | strong | 0.035 | 0.675 | 0.743 | 0.869 | 0.912 | 0.695 | 3 (19%) | 13 |
| product management (48) | 16 | plausible | 0.021 | 0.375 | 0.569 | 0.687 | 0.942 | 0.536 | 10 (63%) | 6 |
| product management (48) | 16 | weak | 0.012 | 0.029 | 0.049 | 0.429 | 0.555 | 0.182 | 16 (100%) | 0 |
| embedded engineering (24) | 8 | strong | 0.381 | 0.659 | 0.727 | 0.791 | 0.871 | 0.661 | 2 (25%) | 6 |
| embedded engineering (24) | 8 | plausible | 0.291 | 0.300 | 0.394 | 0.714 | 0.796 | 0.451 | 6 (75%) | 2 |
| embedded engineering (24) | 8 | weak | 0.091 | 0.120 | 0.300 | 0.348 | 0.350 | 0.236 | 8 (100%) | 0 |
| machine learning engineering (24) | 8 | strong | 0.279 | 0.678 | 0.724 | 0.746 | 0.791 | 0.625 | 2 (25%) | 6 |
| machine learning engineering (24) | 8 | plausible | 0.235 | 0.450 | 0.694 | 0.712 | 0.768 | 0.537 | 4 (50%) | 4 |
| machine learning engineering (24) | 8 | weak | 0.055 | 0.085 | 0.148 | 0.284 | 0.292 | 0.159 | 8 (100%) | 0 |
| marketing (18) | 6 | strong | 0.643 | 0.720 | 0.834 | 0.864 | 0.888 | 0.790 | 0 (0%) | 6 |
| marketing (18) | 6 | plausible | 0.370 | 0.423 | 0.440 | 0.454 | 0.790 | 0.486 | 5 (83%) | 1 |
| marketing (18) | 6 | weak | 0.016 | 0.017 | 0.292 | 0.370 | 0.396 | 0.185 | 6 (100%) | 0 |
| product marketing (12) | 4 | strong | 0.702 | 0.841 | 0.875 | 0.954 | 0.954 | 0.843 | 0 (0%) | 4 |
| product marketing (12) | 4 | plausible | 0.409 | 0.440 | 0.622 | 0.752 | 0.752 | 0.556 | 2 (50%) | 2 |
| product marketing (12) | 4 | weak | 0.013 | 0.169 | 0.272 | 0.429 | 0.429 | 0.221 | 4 (100%) | 0 |
| product design (12) | 4 | strong | 0.680 | 0.702 | 0.741 | 0.770 | 0.770 | 0.723 | 0 (0%) | 4 |
| product design (12) | 4 | plausible | 0.319 | 0.419 | 0.794 | 0.831 | 0.831 | 0.591 | 2 (50%) | 2 |
| product design (12) | 4 | weak | 0.002 | 0.008 | 0.012 | 0.492 | 0.492 | 0.129 | 4 (100%) | 0 |
| data science (9) | 3 | strong | 0.395 | 0.395 | 0.440 | 0.739 | 0.739 | 0.525 | 2 (67%) | 1 |
| data science (9) | 3 | plausible | 0.300 | 0.300 | 0.348 | 0.440 | 0.440 | 0.363 | 3 (100%) | 0 |
| data science (9) | 3 | weak | 0.012 | 0.012 | 0.185 | 0.397 | 0.397 | 0.198 | 3 (100%) | 0 |
| devops engineering (9) | 3 | strong | 0.650 | 0.650 | 0.772 | 0.888 | 0.888 | 0.770 | 0 (0%) | 3 |
| devops engineering (9) | 3 | plausible | 0.485 | 0.485 | 0.655 | 0.699 | 0.699 | 0.613 | 1 (33%) | 2 |
| devops engineering (9) | 3 | weak | 0.023 | 0.023 | 0.135 | 0.666 | 0.666 | 0.275 | 2 (67%) | 1 |
| fullstack engineering (6) | 2 | strong | 0.198 | 0.198 | 0.422 | 0.422 | 0.422 | 0.310 | 2 (100%) | 0 |
| fullstack engineering (6) | 2 | plausible | 0.211 | 0.211 | 0.260 | 0.260 | 0.260 | 0.235 | 2 (100%) | 0 |
| fullstack engineering (6) | 2 | weak | 0.146 | 0.146 | 0.273 | 0.273 | 0.273 | 0.210 | 2 (100%) | 0 |
| growth marketing (6) | 2 | strong | 0.760 | 0.760 | 0.899 | 0.899 | 0.899 | 0.830 | 0 (0%) | 2 |
| growth marketing (6) | 2 | plausible | 0.753 | 0.753 | 0.907 | 0.907 | 0.907 | 0.830 | 0 (0%) | 2 |
| growth marketing (6) | 2 | weak | 0.042 | 0.042 | 0.462 | 0.462 | 0.462 | 0.252 | 2 (100%) | 0 |
| embedded systems engineering (6) | 2 | strong | 0.694 | 0.694 | 0.763 | 0.763 | 0.763 | 0.728 | 0 (0%) | 2 |
| embedded systems engineering (6) | 2 | plausible | 0.522 | 0.522 | 0.605 | 0.605 | 0.605 | 0.564 | 1 (50%) | 1 |
| embedded systems engineering (6) | 2 | weak | 0.178 | 0.178 | 0.333 | 0.333 | 0.333 | 0.256 | 2 (100%) | 0 |
| client success (3) | 1 | strong | 0.910 | 0.910 | 0.910 | 0.910 | 0.910 | 0.910 | 0 (0%) | 1 |
| client success (3) | 1 | plausible | 0.773 | 0.773 | 0.773 | 0.773 | 0.773 | 0.773 | 0 (0%) | 1 |
| client success (3) | 1 | weak | 0.396 | 0.396 | 0.396 | 0.396 | 0.396 | 0.396 | 1 (100%) | 0 |
| systems engineering (3) | 1 | strong | 0.666 | 0.666 | 0.666 | 0.666 | 0.666 | 0.666 | 0 (0%) | 1 |
| systems engineering (3) | 1 | plausible | 0.442 | 0.442 | 0.442 | 0.442 | 0.442 | 0.442 | 1 (100%) | 0 |
| systems engineering (3) | 1 | weak | 0.300 | 0.300 | 0.300 | 0.300 | 0.300 | 0.300 | 1 (100%) | 0 |

## Why strong candidates still miss the floor

Of the 23 strong candidates below 0.6, 19 are capped by a must-have the scorer could not evidence (the constructive label passed on exact skill names, but the scorer's requirement-text evidence did not), 1 are crushed by function alignment, and 9 carry a seniority penalty below 0.75. Two concrete behaviours to note (they are scorer issues, not calibration issues, and the monotone map cannot fix them):

- The title family classifier reads domain words in a job title as the function: "Senior Product Manager, AI-Driven Sales Solutions" classified as sales against a product-management target scores alignment 0.1 (cal-124-strong: fit 0.035 despite full must-have coverage).
- Phrase must-haves ("Bachelor's degree or equivalent experience", "Comfortable navigating and debugging large codebases") whose seeds sit outside the skill map score near zero even when the candidate's points name them, which sets the must-have cap low.

## The lane floor re-expressed

The Platt map (`packages/match/src/calibration.ts`, fitted by `scripts/eval/calibration-fit.mts` with 5-fold held-out
checks — log loss per pool below) re-anchors the raw score as P(strong). The 0.6 lane floor now means "more likely
than not a strong candidate"; the raw score that corresponds to P(strong) = 0.6:

| pool | n | a | b | raw at P(strong)=0.6 | cv log loss | cv base-rate loss |
|---|--:|--:|--:|--:|--:|--:|
| software | 159 | 6.34 | -3.69 | 0.645 | 0.472 | 0.637 |
| sales | 60 | 10.91 | -7.42 | 0.718 | 0.387 | 0.637 |
| product_gtm | 96 | 7.02 | -4.84 | 0.747 | 0.438 | 0.637 |
| global (fallback) | 318 | 6.51 | -4.14 | 0.698 | - | - |

Every pool beats its base rate out of fold, so the map carries real signal; the floor lands where the old scale
always pretended it was (0.6-0.75 raw), which is the honest version of "0.6 = plausible and better".

## What this measures

- The raw scale compresses the labelled classes: strong (median 0.72) and plausible (median 0.44) overlap heavily, and 23 of 106 strong candidates land below the 0.6 floor — the NORI-27 finding (0.20-0.44 against the floor) reproduces here as a property of the scale, not of those particular postings. Weak is nearly clean (1 of 106 above the floor), so the floor mostly fails by holding good candidates out, not by letting bad ones in.
- The calibrated map is fit from these pairs per function family (families with too few pairs pool together), mapping raw fit to P(strong | raw score). The floor is then re-expressed as the raw score at which that probability reaches the lane's intended meaning.
- This run costs $0.003 (embeddings only).

## The lexical arm (BM25 fused with the dense rank)

`packages/match/src/bm25.ts` adds the lexical arm: BM25 over the spec document (title twice, requirement phrases, skill
names, tokenised with the fit scorer's own stemmer) against the candidate's career-point tokens, min-max normalised per
corpus and fused `0.6 * dense + 0.4 * lexical`. The dense arm is over-fetched 2x (400) and the fused order cut back to
the 200 detailed fit candidates. `scripts/eval/hybrid-tune.mts` tuned the combination on this set in the honest rank
protocol (each candidate ranks all 106 postings; its own posting judged relevant; TalentCLEF Task A's protocol):

| arm | held-out AUC (find the judged posting) |
|---|--:|
| dense only (cosine) | 0.933 |
| lexical only (BM25) | 0.947 |
| fused, alpha 0.45 (tuner's pick) | 0.954 |
| fused, alpha 0.6 (shipped) | ~0.95-0.954 |

Caveat kept deliberately: the labelled candidates were constructed by naming the spec's skills exactly, which inflates
the lexical arm's measured strength. The shipped weight therefore leans dense (0.6, inside the range Bruch et al.,
TOIS 2023 measured best) rather than the tuner's optimum; re-tune against real outcome labels when they exist. Run
time cost: one spec load per over-fetched window, no new model call.
