# Calibration scoring report

Generated 2026-12-03T09:01:20.874Z from scripts/eval/fixtures/calibration.json (106 postings, 358 labelled pairs), scored through the real pipeline: real spec v1, live embeddings, `scoreFit` exactly as the shortlist calls it. Labels are constructive (strong / plausible / weak by the posting's own must-haves; see the builder). Raw scores: scripts/eval/results/calibration-scores-run2.json.

## Score distribution per label class

| group | n | label | min | p25 | median | p75 | max | mean | below 0.6 | at/above 0.6 |
|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|
| all | 127 | strong | 0.021 | 0.703 | 0.773 | 0.834 | 0.981 | 0.746 | 13 (10%) | 114 |
| all | 124 | plausible | 0.032 | 0.300 | 0.420 | 0.571 | 0.909 | 0.446 | 95 (77%) | 29 |
| all | 107 | weak | 0.002 | 0.042 | 0.198 | 0.333 | 0.666 | 0.200 | 106 (99%) | 1 |

The lane floor is 0.6. Of the strong candidates 13 of 127 (10%) score below it; of the weak candidates 1 score at or above it. A raw score of 0.6 therefore does not mean "a plausible candidate": the classes overlap on the raw scale, which is what the calibration map (PR 3) re-anchors.

## Per function family

| group | n | label | min | p25 | median | p75 | max | mean | below 0.6 | at/above 0.6 |
|---|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|
| backend engineering (89) | 30 | strong | 0.380 | 0.657 | 0.742 | 0.807 | 0.891 | 0.716 | 4 (13%) | 26 |
| backend engineering (89) | 32 | plausible | 0.176 | 0.259 | 0.374 | 0.500 | 0.748 | 0.388 | 28 (88%) | 4 |
| backend engineering (89) | 27 | weak | 0.015 | 0.135 | 0.219 | 0.328 | 0.410 | 0.222 | 27 (100%) | 0 |
| sales (62) | 20 | strong | 0.681 | 0.765 | 0.815 | 0.870 | 0.945 | 0.812 | 0 (0%) | 20 |
| sales (62) | 22 | plausible | 0.271 | 0.303 | 0.396 | 0.535 | 0.833 | 0.445 | 17 (77%) | 5 |
| sales (62) | 20 | weak | 0.008 | 0.019 | 0.071 | 0.359 | 0.498 | 0.164 | 20 (100%) | 0 |
| product management (55) | 22 | strong | 0.021 | 0.681 | 0.801 | 0.830 | 0.942 | 0.700 | 4 (18%) | 18 |
| product management (55) | 17 | plausible | 0.032 | 0.371 | 0.440 | 0.589 | 0.712 | 0.473 | 13 (76%) | 4 |
| product management (55) | 16 | weak | 0.012 | 0.029 | 0.049 | 0.332 | 0.440 | 0.155 | 16 (100%) | 0 |
| embedded engineering (29) | 10 | strong | 0.381 | 0.706 | 0.773 | 0.822 | 0.963 | 0.745 | 1 (10%) | 9 |
| embedded engineering (29) | 11 | plausible | 0.131 | 0.291 | 0.300 | 0.440 | 0.607 | 0.349 | 10 (91%) | 1 |
| embedded engineering (29) | 8 | weak | 0.111 | 0.270 | 0.283 | 0.350 | 0.382 | 0.267 | 8 (100%) | 0 |
| machine learning engineering (27) | 12 | strong | 0.450 | 0.709 | 0.765 | 0.784 | 0.802 | 0.730 | 1 (8%) | 11 |
| machine learning engineering (27) | 8 | plausible | 0.235 | 0.271 | 0.292 | 0.809 | 0.866 | 0.463 | 5 (63%) | 3 |
| machine learning engineering (27) | 7 | weak | 0.055 | 0.077 | 0.135 | 0.230 | 0.284 | 0.151 | 7 (100%) | 0 |
| marketing (20) | 8 | strong | 0.645 | 0.769 | 0.791 | 0.889 | 0.938 | 0.808 | 0 (0%) | 8 |
| marketing (20) | 6 | plausible | 0.370 | 0.440 | 0.657 | 0.767 | 0.790 | 0.598 | 3 (50%) | 3 |
| marketing (20) | 6 | weak | 0.017 | 0.017 | 0.304 | 0.370 | 0.522 | 0.208 | 6 (100%) | 0 |
| product marketing (15) | 6 | strong | 0.630 | 0.783 | 0.854 | 0.881 | 0.968 | 0.817 | 0 (0%) | 6 |
| product marketing (15) | 4 | plausible | 0.370 | 0.440 | 0.629 | 0.665 | 0.665 | 0.526 | 2 (50%) | 2 |
| product marketing (15) | 5 | weak | 0.013 | 0.169 | 0.272 | 0.344 | 0.405 | 0.241 | 5 (100%) | 0 |
| product design (14) | 4 | strong | 0.725 | 0.748 | 0.770 | 0.796 | 0.796 | 0.760 | 0 (0%) | 4 |
| product design (14) | 6 | plausible | 0.319 | 0.419 | 0.522 | 0.704 | 0.860 | 0.542 | 4 (67%) | 2 |
| product design (14) | 4 | weak | 0.002 | 0.008 | 0.012 | 0.274 | 0.274 | 0.074 | 4 (100%) | 0 |
| devops engineering (10) | 3 | strong | 0.834 | 0.834 | 0.860 | 0.981 | 0.981 | 0.892 | 0 (0%) | 3 |
| devops engineering (10) | 4 | plausible | 0.135 | 0.776 | 0.803 | 0.860 | 0.860 | 0.643 | 1 (25%) | 3 |
| devops engineering (10) | 3 | weak | 0.032 | 0.032 | 0.363 | 0.666 | 0.666 | 0.354 | 2 (67%) | 1 |
| data science (9) | 3 | strong | 0.396 | 0.396 | 0.743 | 0.788 | 0.788 | 0.642 | 1 (33%) | 2 |
| data science (9) | 3 | plausible | 0.300 | 0.300 | 0.348 | 0.440 | 0.440 | 0.363 | 3 (100%) | 0 |
| data science (9) | 3 | weak | 0.012 | 0.012 | 0.185 | 0.397 | 0.397 | 0.198 | 3 (100%) | 0 |
| fullstack engineering (7) | 2 | strong | 0.455 | 0.455 | 0.459 | 0.459 | 0.459 | 0.457 | 2 (100%) | 0 |
| fullstack engineering (7) | 3 | plausible | 0.198 | 0.198 | 0.211 | 0.260 | 0.260 | 0.223 | 3 (100%) | 0 |
| fullstack engineering (7) | 2 | weak | 0.201 | 0.201 | 0.273 | 0.273 | 0.273 | 0.237 | 2 (100%) | 0 |
| growth marketing (7) | 3 | strong | 0.753 | 0.753 | 0.763 | 0.899 | 0.899 | 0.805 | 0 (0%) | 3 |
| growth marketing (7) | 2 | plausible | 0.509 | 0.509 | 0.909 | 0.909 | 0.909 | 0.709 | 1 (50%) | 1 |
| growth marketing (7) | 2 | weak | 0.042 | 0.042 | 0.462 | 0.462 | 0.462 | 0.252 | 2 (100%) | 0 |
| embedded systems engineering (7) | 2 | strong | 0.715 | 0.715 | 0.783 | 0.783 | 0.783 | 0.749 | 0 (0%) | 2 |
| embedded systems engineering (7) | 3 | plausible | 0.333 | 0.333 | 0.522 | 0.605 | 0.605 | 0.487 | 2 (67%) | 1 |
| embedded systems engineering (7) | 2 | weak | 0.198 | 0.198 | 0.254 | 0.254 | 0.254 | 0.226 | 2 (100%) | 0 |
| client success (4) | 1 | strong | 0.918 | 0.918 | 0.918 | 0.918 | 0.918 | 0.918 | 0 (0%) | 1 |
| client success (4) | 2 | plausible | 0.396 | 0.396 | 0.457 | 0.457 | 0.457 | 0.426 | 2 (100%) | 0 |
| client success (4) | 1 | weak | 0.348 | 0.348 | 0.348 | 0.348 | 0.348 | 0.348 | 1 (100%) | 0 |
| systems engineering (3) | 1 | strong | 0.688 | 0.688 | 0.688 | 0.688 | 0.688 | 0.688 | 0 (0%) | 1 |
| systems engineering (3) | 1 | plausible | 0.447 | 0.447 | 0.447 | 0.447 | 0.447 | 0.447 | 1 (100%) | 0 |
| systems engineering (3) | 1 | weak | 0.300 | 0.300 | 0.300 | 0.300 | 0.300 | 0.300 | 1 (100%) | 0 |

## Why strong candidates still miss the floor

Of the 13 strong candidates below 0.6, 8 are capped by a must-have the scorer could not evidence (the constructive label passed on exact skill names, but the scorer's requirement-text evidence did not), 2 are crushed by function alignment, and 6 carry a seniority penalty below 0.75. Two concrete behaviours to note (they are scorer issues, not calibration issues, and the monotone map cannot fix them):

- The title family classifier reads domain words in a job title as the function: "Senior Product Manager, AI-Driven Sales Solutions" classified as sales against a product-management target scores alignment 0.1 (cal-124-strong: fit 0.035 despite full must-have coverage).
- Phrase must-haves ("Bachelor's degree or equivalent experience", "Comfortable navigating and debugging large codebases") whose seeds sit outside the skill map score near zero even when the candidate's points name them, which sets the must-have cap low.

## What this measures

- The raw scale compresses the labelled classes: strong (median 0.72) and plausible (median 0.44) overlap heavily, and 13 of 127 strong candidates land below the 0.6 floor — the NORI-27 finding (0.20-0.44 against the floor) reproduces here as a property of the scale, not of those particular postings. Weak is nearly clean (1 of 107 above the floor), so the floor mostly fails by holding good candidates out, not by letting bad ones in.
- The calibrated map is fit from these pairs per function family (families with too few pairs pool together), mapping raw fit to P(strong | raw score). The floor is then re-expressed as the raw score at which that probability reaches the lane's intended meaning.
- This run costs $0.008 (embeddings only).

## What changed from run 1 (PRE-66 B2)

Run 1's labels were wrong in two ways, and its point skills were never canonicalized, so its numbers mixed
scorer error with benchmark error. The builder's deterministic checker now audits the same must-have row set
the scorer enforces - `buildRequirements` restricted to must-have rows, so required skills-list entries
("Go", "R", "Python") the old audit never saw are now part of every label - treats expired or in-progress
certification points as non-evidence, requires named-credential evidence for licence/certification musts,
and blocks "strong" when any seeded row or certification must is missing. Postings that lost a class were
re-constructed by the builder's `--topup` mode (relabeled in place first, then slot repairs - model-rerun,
mechanical demotion, or berth-acceptance, each re-checked by the same checker). 5 of the old 23 below-floor
strongs trace to labels that counted lapsed credentials; 7 to skills-list musts the audit never covered.

Second correction: both eval harnesses (`calibration-score.mts`, `fit-benchmark.mts`) now canonicalize
fixture point skills with `canonicalSkills`, exactly as `loadMatchProfile` does in production
(packages/match/src/profile.ts). `skillRelation` compares raw strings and assumes canonical input, so raw
fixture spellings ("Go" against the canonical "go") silently scored 0 on seeded routes in every run-1-style
scoring.

Corrected result: **13 of 127 strongs below the raw 0.6 floor (10%), 33 capped**, against run 1's 23 of 106
(22%). The residue is scorer-side and maps one-to-one onto the root-cause classes in
`docs/eval/score-root-cause-m1.md` and `docs/eval/score-root-cause-m2.md`: title-family misreads
(cal-124 and its rebuild at 0.02-0.04), phrase-reach musts (location, graduation-window, behavioural rows:
cal-092, cal-067, cal-014, cal-100), seed/ontology reach (cal-111 "identity and access management",
cal-037 "Strong coding and software design skills"), bare-skill rows the checker accepts on point text and
the scorer does not (cal-068), and uncapped coverage-path lows (cal-003, cal-050, cal-123, cal-001-strong-2).
Four postings have no candidate of one class after honest re-audit (cal-042, cal-089, cal-105, cal-124 lack
a plausible; cal-089 a weak) - recorded, not papered over.

The label counts: 127 strong / 124 plausible / 107 weak over 106 postings (358 pairs; 5 slots unassembled).
Spend: under $0.95 for the full relabel+repair campaign (small-tier completions only).
