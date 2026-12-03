# Fit benchmark, run3: the hand-labelled resume x posting scoring set

Generated 2026-12-03T09:11:55.718Z from the fixture set in packages/match/src/benchmark/fixtures.ts (22 postings, 88 labelled pairs), plus the calibration set re-scored on the same scorer (106 postings, 358 pairs). Hand labels follow the calibration convention (strong/plausible/weak) extended with an explicit irrelevant class; scoring goes through `scoreFit` exactly as the shortlist calls it with live embeddings. Raw scores: scripts/eval/results/fit-benchmark-run3.json.

Persona mix: senior_ic, contractor, new_grad, non_tech, career_changer; failure classes: baseline, phrase-requirement, missing-evidence, domain-words-in-title, transferable-skills, title-vs-content, quality-cap.

## Label classes

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 22 | 0.396 | 0.710 | 0.827 | 0.911 | 0.946 | 0.781 | 19 (86%) | 0.236 | 0.607 | 0.826 | 0.865 | 0.890 | 0.722 | 17 (77%) |
| plausible | 22 | 0.138 | 0.263 | 0.447 | 0.573 | 0.857 | 0.446 | 5 (23%) | 0.003 | 0.110 | 0.277 | 0.386 | 0.852 | 0.291 | 2 (9%) |
| weak | 22 | 0.026 | 0.133 | 0.217 | 0.367 | 0.604 | 0.250 | 1 (5%) | 0.029 | 0.049 | 0.067 | 0.105 | 0.537 | 0.101 | 0 (0%) |
| irrelevant | 22 | 0.003 | 0.005 | 0.013 | 0.024 | 0.079 | 0.020 | 0 (0%) | 0.001 | 0.009 | 0.025 | 0.027 | 0.040 | 0.021 | 0 (0%) |

Raw score at/above 0.6 per class; the calibrated column is the probability the production floor reads
(P(strong candidate), see packages/match/src/calibration.ts).

## The floor as a gate (precision / recall)

| gate | precision | recall | tp | fp | fn |
|---|--:|--:|--:|--:|--:|
| strong admitted, raw score | 0.760 | 0.864 | 19 | 6 | 3 |
| strong admitted, calibrated | 0.895 | 0.773 | 17 | 2 | 5 |
| strong or plausible admitted, raw score | 0.960 | 0.545 | 24 | 1 | 20 |
| strong or plausible admitted, calibrated | 1.000 | 0.432 | 19 | 0 | 25 |

## Failure classes

| tag | pairs | strong | strong below floor | weak/irrelevant admitted |
|---|--:|--:|--:|--:|
| baseline | 26 | 8 | 1 | 0 |
| transferable-skills | 19 | 1 | 0 | 0 |
| phrase-requirement | 18 | 9 | 2 | 0 |
| domain-words-in-title | 16 | 4 | 1 | 0 |
| missing-evidence | 9 | 3 | 1 | 0 |
| title-vs-content | 8 | 2 | 1 | 0 |
| quality-cap | 4 | 1 | 0 | 0 |

## Per-requirement evidence audit

Expected evidence: 143 must-have rows across 70 pairs; 116 scored at 0.5 or better, 27 missed at the relevant bar (score 0.5 up). False credits (evidence the hand label says is absent, scored at 0.35 or better): 50. Missed evidence, most repeated first:

| requirement | missed n | tags | pairs |
|---|--:|---|---|
| A track record of shipping reliable software | 2 | phrase-requirement | fb-002-strong, fb-002-plausible |
| Comfortable partnering directly with engineering and design | 2 | domain-words-in-title | fb-004-plausible, fb-021-plausible |
| Consistent over-quota attainment you can show with numbers | 2 | title-vs-content | fb-006-strong, fb-006-plausible |
| 5+ years operating production systems | 2 | unspecified, transferable-skills | fb-007-strong, fb-007-plausible |
| Comfortable breaking a large App into modules | 2 | transferable-skills | fb-011-strong, fb-011-plausible |
| 3+ years shipping production web applications | 2 | unspecified, transferable-skills | fb-012-strong, fb-012-plausible |
| Strong written and verbal communication skills | 1 | phrase-requirement | fb-002-strong |
| Bachelor's degree in Computer Science or equivalent practical experience | 1 | phrase-requirement | fb-002-weak |
| Experience mentoring mid-level engineers | 1 | domain-words-in-title | fb-003-strong |
| Experience landing and growing accounts with VP-level buyers | 1 | title-vs-content | fb-006-plausible |
| Strong communication to non-technical partners | 1 | transferable-skills | fb-008-plausible |
| Graduate of an accredited nursing program (BSN preferred) | 1 | missing-evidence | fb-009-strong |
| 6+ years in infrastructure engineering | 1 | phrase-requirement | fb-013-strong |
| Comfortable working with large, messy datasets | 1 | phrase-requirement | fb-014-plausible |
| Experience carrying and consistently hitting an enterprise quota | 1 | transferable-skills | fb-016-plausible |
| Comfortable building relationships with VP and C-level buyers | 1 | transferable-skills | fb-016-plausible |
| Excellent written and verbal communication | 1 | transferable-skills | fb-016-plausible |
| 4+ years in product marketing for technical products | 1 | transferable-skills | fb-017-plausible |
| Comfortable writing for engineers and executives alike | 1 | transferable-skills | fb-017-plausible |
| Comfortable presenting financial results to leadership | 1 | transferable-skills | fb-018-plausible |
| Experience operating high-throughput or rate-limited services | 1 | domain-words-in-title | fb-022-plausible |


## What the baseline shows

Run `run3` is the baseline of the CURRENT scorer, recorded before any change (PRE-66 Phase 1). Reading the tables:

- Phrase must-haves still lead the missed-evidence table: tenure phrasings, communication and behaviour phrases ("Comfortable partnering directly with engineering and design", "Strong written and verbal communication skills") whose substance the candidate's points carry in other words. Semantic overlap carries some of these but misses the rest, and every missed must-have sets the cap low.
- Domain words in titles: most of the domain-words-in-title strong pairs land below the floor - the title family classifier reads the product line ("AI-Driven Sales Solutions") as the function and crushes a complete candidate.
- The false-credit rows are the honest cost of the current acceptance floor: with semantic evidence carrying most rows, requirements the hand label says are absent score 0.35 or better on 41 rows, and years-phrases ("4+ years of X") clear at 0.8+ on a bare exact skill match because the years-depth floor is 0.55. Phase 2 has to raise the evidence bar for weak matches while raising the evidence reach for phrase requirements.
- The hand set is deliberately phrase-adversarial (the classes were chosen from the calibration diagnosis), so its strong recall is lower than the calibration set's; the calibration table above is the faithful-coverage check. A Phase 2 fix has to move both, not just the hand set.

## Calibration set, re-scored (comparison)

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 127 | 0.380 | 0.714 | 0.790 | 0.848 | 0.985 | 0.771 | 116 (91%) | 0.148 | 0.650 | 0.743 | 0.828 | 0.948 | 0.708 | 107 (84%) |
| plausible | 124 | 0.135 | 0.300 | 0.429 | 0.605 | 0.942 | 0.458 | 32 (26%) | 0.011 | 0.097 | 0.169 | 0.408 | 0.887 | 0.278 | 17 (14%) |
| weak | 107 | 0.002 | 0.043 | 0.201 | 0.348 | 0.666 | 0.204 | 1 (1%) | 0.001 | 0.011 | 0.056 | 0.123 | 0.630 | 0.080 | 1 (1%) |

Strong median: hand set 0.826, calibration set 0.743; both sets are scored by the same code path, so a change that helps one but not the other is overfitting to the hand labels.

This run cost $0.004 (embeddings only).

## What this run measured (PRE-66 Phase 2, rescope)

The rescored `requirement-evidence` branch against the corrected baseline (`fit-benchmark-run2.md`):
canonicalized point skills, honest calibration labels, and scorer changes limited to the three
root-cause classes the investigation confirmed - phrase reach (the descriptive-requirement evidence
path: a posting's own key phrase, named soft-skill behaviours, noun anchors, a steeper semantic ramp on
uncapped phrase rows), ontology-id reach (the phrase path now runs as a fallback for EVERY requirement,
best route wins, so a requirement whose ESCO/O*NET seed cannot reach the points still reads phrase,
word or semantic evidence), and the title-family head-noun fix in roles.ts (compound titles stop
classifying into their product tail). The exonerated mechanisms stay untouched: the must-have cap
arithmetic, the lane prefilter, and the years-depth scaling (the WIP's ratio change was withdrawn).

Hand set, strongs above the raw 0.6 lane floor: **15/22 -> 19/22 (68% -> 86%)**; above the calibrated
floor (what production gates on): **12/22 -> 17/22 (55% -> 77%)**. Still below: fb-007 ("5+ years
operating production systems"), fb-013 ("6+ years in infrastructure engineering"), fb-002 ("A track
record of shipping reliable software") - phrase-shaped musts whose stated-minimum tenure the noun-anchor
path cannot size. Calibration set (relabeled fixture, same scorer): strongs above floor 114/128 ->
116/127; the calibration residue keeps the same shape this investigation already attributed
(title misread cal-124, location/graduation/behaviour phrase rows, IAM and coding-design seed rows, and
the coverage-path lows).

Over-credit stays contained on the scale production gates: plausibles above the calibrated floor 2/22
(unchanged), weaks 0/22 (unchanged); on the calibration set 15/123 -> 17/124 plausible, weak 1/106 -> 1/107.
The raw-floor gain in the strong class is the intended partial credit: a candidate missing one
behavioural or policy must is no longer driven to a flat cap by an all-or-nothing phrase row.
