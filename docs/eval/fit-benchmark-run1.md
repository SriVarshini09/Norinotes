# Fit benchmark, run1: the hand-labelled resume x posting scoring set

Generated 2026-12-03T06:10:15.080Z from the fixture set in packages/match/src/benchmark/fixtures.ts (22 postings, 88 labelled pairs), plus the calibration set re-scored on the same scorer (106 postings, 318 pairs). Hand labels follow the calibration convention (strong/plausible/weak) extended with an explicit irrelevant class; scoring goes through `scoreFit` exactly as the shortlist calls it with live embeddings. Raw scores: scripts/eval/results/fit-benchmark-run1.json.

Persona mix: senior_ic, contractor, new_grad, non_tech, career_changer; failure classes: baseline, phrase-requirement, missing-evidence, domain-words-in-title, transferable-skills, title-vs-content, quality-cap.

## Label classes

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 22 | 0.033 | 0.510 | 0.710 | 0.780 | 0.904 | 0.621 | 15 (68%) | 0.010 | 0.389 | 0.607 | 0.779 | 0.865 | 0.540 | 12 (55%) |
| plausible | 22 | 0.022 | 0.251 | 0.379 | 0.504 | 0.788 | 0.373 | 3 (14%) | 0.003 | 0.087 | 0.174 | 0.360 | 0.787 | 0.236 | 2 (9%) |
| weak | 22 | 0.012 | 0.127 | 0.189 | 0.270 | 0.604 | 0.215 | 1 (5%) | 0.009 | 0.035 | 0.061 | 0.077 | 0.537 | 0.087 | 0 (0%) |
| irrelevant | 22 | 0.002 | 0.005 | 0.013 | 0.024 | 0.064 | 0.018 | 0 (0%) | 0.001 | 0.009 | 0.025 | 0.027 | 0.036 | 0.021 | 0 (0%) |

Raw score at/above 0.6 per class; the calibrated column is the probability the production floor reads
(P(strong candidate), see packages/match/src/calibration.ts).

## The floor as a gate (precision / recall)

| gate | precision | recall | tp | fp | fn |
|---|--:|--:|--:|--:|--:|
| strong admitted, raw score | 0.789 | 0.682 | 15 | 4 | 7 |
| strong admitted, calibrated | 0.857 | 0.545 | 12 | 2 | 10 |
| strong or plausible admitted, raw score | 0.947 | 0.409 | 18 | 1 | 26 |
| strong or plausible admitted, calibrated | 1.000 | 0.318 | 14 | 0 | 30 |

## Failure classes

| tag | pairs | strong | strong below floor | weak/irrelevant admitted |
|---|--:|--:|--:|--:|
| baseline | 26 | 8 | 4 | 0 |
| transferable-skills | 19 | 1 | 0 | 0 |
| phrase-requirement | 18 | 9 | 4 | 0 |
| domain-words-in-title | 16 | 4 | 3 | 0 |
| missing-evidence | 9 | 3 | 1 | 0 |
| title-vs-content | 8 | 2 | 1 | 0 |
| quality-cap | 4 | 1 | 0 | 0 |

## Per-requirement evidence audit

Expected evidence: 143 must-have rows across 65 pairs; 90 scored at 0.5 or better, 53 missed at the relevant bar (score 0.5 up). False credits (evidence the hand label says is absent, scored at 0.35 or better): 41. Missed evidence, most repeated first:

| requirement | missed n | tags | pairs |
|---|--:|---|---|
| Comfortable partnering directly with engineering and design | 4 | domain-words-in-title | fb-004-strong, fb-004-plausible, fb-021-strong, fb-021-plausible |
| Excellent written and verbal communication | 3 | phrase-requirement, transferable-skills, unspecified | fb-016-strong, fb-016-plausible, fb-016-weak |
| Deep experience with Go | 2 | unspecified | fb-001-strong, fb-001-plausible |
| A track record of shipping reliable software | 2 | phrase-requirement | fb-002-strong, fb-002-plausible |
| Strong written and verbal communication skills | 2 | phrase-requirement | fb-002-strong, fb-002-plausible |
| Comfortable working with stakeholders to define metrics | 2 | title-vs-content | fb-005-strong, fb-005-plausible |
| Consistent over-quota attainment you can show with numbers | 2 | title-vs-content | fb-006-strong, fb-006-plausible |
| 5+ years operating production systems | 2 | unspecified, transferable-skills | fb-007-strong, fb-007-plausible |
| Strong communication to non-technical partners | 2 | unspecified, transferable-skills | fb-008-strong, fb-008-plausible |
| Comfortable explaining technical decisions clearly | 2 | phrase-requirement, transferable-skills | fb-010-strong, fb-010-plausible |
| Comfortable breaking a large App into modules | 2 | transferable-skills | fb-011-strong, fb-011-plausible |
| 3+ years shipping production web applications | 2 | unspecified, transferable-skills | fb-012-strong, fb-012-plausible |
| You have woken up for on-call pages and made the system better afterwards | 2 | phrase-requirement | fb-013-strong, fb-013-plausible |
| Comfortable writing for engineers and executives alike | 2 | phrase-requirement, transferable-skills | fb-017-strong, fb-017-plausible |
| Comfortable presenting financial results to leadership | 2 | unspecified, transferable-skills | fb-018-strong, fb-018-plausible |
| Comfortable operating a service with an on-call rotation | 2 | missing-evidence | fb-019-strong, fb-019-plausible |
| Bachelor's degree in Computer Science or equivalent practical experience | 1 | phrase-requirement | fb-002-weak |
| Experience mentoring mid-level engineers | 1 | domain-words-in-title | fb-003-strong |
| Experience shipping B2B SaaS products end to end | 1 | domain-words-in-title | fb-004-plausible |
| Experience landing and growing accounts with VP-level buyers | 1 | title-vs-content | fb-006-plausible |
| Comfortable running a full sales cycle from demo to close | 1 | title-vs-content | fb-006-plausible |
| Track record of improving reliability after incidents | 1 | unspecified | fb-007-strong |
| 4+ years of applied statistics or experimentation work | 1 | transferable-skills | fb-008-plausible |
| Graduate of an accredited nursing program (BSN preferred) | 1 | missing-evidence | fb-009-strong |
| 6+ years in infrastructure engineering | 1 | phrase-requirement | fb-013-strong |
| Comfortable narrating outages and writing postmortems | 1 | phrase-requirement | fb-013-plausible |
| Comfortable working with large, messy datasets | 1 | phrase-requirement | fb-014-plausible |
| Comfortable running usability research sessions | 1 | phrase-requirement | fb-015-strong |
| Experience carrying and consistently hitting an enterprise quota | 1 | transferable-skills | fb-016-plausible |
| Comfortable building relationships with VP and C-level buyers | 1 | transferable-skills | fb-016-plausible |
| Experience running competitive analyses and win-loss reviews | 1 | phrase-requirement | fb-017-strong |
| 4+ years in product marketing for technical products | 1 | transferable-skills | fb-017-plausible |
| 3+ years in FP&A, accounting, or corporate finance | 1 | transferable-skills | fb-018-plausible |
| Experience operating high-throughput or rate-limited services | 1 | domain-words-in-title | fb-022-plausible |


## What the baseline shows

Run `run1` is the baseline of the CURRENT scorer, recorded before any change (PRE-66 Phase 1). Reading the tables:

- Phrase must-haves still lead the missed-evidence table: tenure phrasings, communication and behaviour phrases ("Comfortable partnering directly with engineering and design", "Strong written and verbal communication skills") whose substance the candidate's points carry in other words. Semantic overlap carries some of these but misses the rest, and every missed must-have sets the cap low.
- Domain words in titles: most of the domain-words-in-title strong pairs land below the floor - the title family classifier reads the product line ("AI-Driven Sales Solutions") as the function and crushes a complete candidate.
- The false-credit rows are the honest cost of the current acceptance floor: with semantic evidence carrying most rows, requirements the hand label says are absent score 0.35 or better on 41 rows, and years-phrases ("4+ years of X") clear at 0.8+ on a bare exact skill match because the years-depth floor is 0.55. Phase 2 has to raise the evidence bar for weak matches while raising the evidence reach for phrase requirements.
- The hand set is deliberately phrase-adversarial (the classes were chosen from the calibration diagnosis), so its strong recall is lower than the calibration set's; the calibration table above is the faithful-coverage check. A Phase 2 fix has to move both, not just the hand set.

## Calibration set, re-scored (comparison)

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| strong | 106 | 0.035 | 0.635 | 0.724 | 0.810 | 0.951 | 0.683 | 83 (78%) | 0.010 | 0.484 | 0.650 | 0.764 | 0.944 | 0.596 | 65 (61%) |
| plausible | 106 | 0.021 | 0.343 | 0.440 | 0.687 | 0.939 | 0.497 | 36 (34%) | 0.009 | 0.115 | 0.290 | 0.546 | 0.874 | 0.329 | 25 (24%) |
| weak | 106 | 0.002 | 0.042 | 0.183 | 0.333 | 0.666 | 0.202 | 1 (1%) | 0.001 | 0.011 | 0.056 | 0.132 | 0.631 | 0.082 | 1 (1%) |

Strong median: hand set 0.607, calibration set 0.650; both sets are scored by the same code path, so a change that helps one but not the other is overfitting to the hand labels.

This run cost $0.039 (embeddings only).
