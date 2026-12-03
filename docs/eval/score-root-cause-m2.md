# Scoring misses traced end to end (run m1)

Generated 2026-12-03T08:55:47.660Z by scripts/eval/score-trace.mts over 23 representative failing pairs: 14 of the calibration set's below-floor strongs (one per role family, lowest fits first) and 9 pairs the fit-benchmark run-1 audit named. Recomputed live with the scorer exactly as main ships it; embeddings only (plus 4 spec re-reads). Raw facts: scripts/eval/results/score-trace.json.

## Pair traces

| pair | label | run1 fit/cal | classes | title families | capped by |
|---|---|---|---|---|---|
| cal-124-strong-2 | strong | 0.02 | title-family-misread, seed-unreachable | sales vs product | Certified Scrum Product Owner (CSP (w 0.7, cov 0.025) |
| cal-124-strong | strong | 0.04 | title-family-misread | sales vs product | - |
| cal-134-strong | strong | 0.28 | - | software_engineering:data_ml vs software_engineering:data_ml, software_engineering:general | Valid Professional Engineer (PE) l (w 0.9, cov 0) |
| cal-068-strong | strong | 0.38 | skills-list-requirement, ontology-id-unreachable | software_engineering:security vs software_engineering:backend, software_engineering:security | Go (w 0.8, cov 0) |
| cal-092-strong | strong | 0.38 | phrase-no-reach | software_engineering:infrastructure vs software_engineering:general, software_engineering:infrastructure | ability to work onsite in Austin,  (w 1, cov 0.04) |
| cal-067-strong | strong | 0.40 | phrase-no-reach | data_analysis:science vs data_analysis:science, unknown | Willing to relocate to Pittsburgh, (w 1, cov 0.089) |
| cal-014-strong | strong | 0.41 | phrase-no-reach | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:backend | strong problem-solving skills (w 0.8, cov 0) |
| cal-111-strong-2 | strong | 0.44 | ontology-id-unreachable, seed-unreachable | product vs product | identity and access management (w 0.8, cov 0) |
| cal-037-strong-2 | strong | 0.45 | ontology-id-unreachable | software_engineering:data_ml vs software_engineering:data_ml | Strong coding and software design  (w 1, cov 0.128) |
| cal-050-strong | strong | 0.46 | - | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:general | - |
| cal-003-strong | strong | 0.46 | - | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:general | - |
| cal-100-strong | strong | 0.51 | phrase-no-reach | product vs product | Demonstrated ownership mindset wit (w 0.8, cov 0.126) |
| cal-123-strong | strong | 0.54 | - | software_engineering:general vs software_engineering:general, software_engineering:backend | - |
| cal-001-strong-2 | strong | 0.55 | seed-unreachable | software_engineering:infrastructure vs software_engineering:backend, software_engineering:general | - |
| fb-002-strong | strong | 0.51 / 0.39 | phrase-semantic-margin, ontology-id-unreachable | software_engineering:general vs software_engineering:general, software_engineering:full_stack | Strong written and verbal communic (w 0.7, cov 0) |
| fb-004-strong | strong | 0.03 / 0.01 | title-family-misread, ontology-id-unreachable | sales vs product | - |
| fb-007-strong | strong | 0.40 / 0.24 | phrase-no-reach | software_engineering:infrastructure vs software_engineering:infrastructure | 5+ years operating production syst (w 1, cov 0.048) |
| fb-008-strong | strong | 0.51 / 0.39 | ontology-id-unreachable | data_analysis:science vs data_analysis:science | Strong communication to non-techni (w 0.7, cov 0) |
| fb-013-strong | strong | 0.46 / 0.31 | ontology-id-unreachable, phrase-no-reach | software_engineering:infrastructure vs software_engineering:infrastructure | 6+ years in infrastructure enginee (w 1, cov 0.078) |
| fb-016-strong | strong | 0.48 / 0.10 | ontology-id-unreachable | sales vs sales | Excellent written and verbal commu (w 0.7, cov 0) |
| fb-021-strong | strong | 0.04 / 0.01 | title-family-misread, ontology-id-unreachable | healthcare:general vs product | - |
| fb-003-weak | weak | 0.19 / 0.08 | years-not-reflected, phrase-no-reach | software_engineering:frontend vs software_engineering:frontend | Experience mentoring mid-level eng (w 0.7, cov 0) |
| fb-018-weak | weak | 0.10 / 0.03 | ontology-id-unreachable, phrase-no-reach | finance vs unknown | 3+ years in FP&A, accounting, or c (w 1, cov 0) |

### The failing rows, stage by stage

- **cal-124-strong-2** "Certified Scrum Product Owner (CSPO) or equivalent certificati" (w 0.7, years -): seeds finder:agile, specVocab:Certified Scrum Product Owner (CSPO)->certified scrum product owner (cspo); strongest point "Associate Product Manager" ladder 0.00 / words 0.00 / cosine 0.311 -> run1 score - (route semantic); class **seed-unreachable**.





- **cal-068-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Senior Backend Engineer, Sec" ladder 0.00 / words 0.00 / cosine 0.185 -> run1 score - (route none); class **skills-list-requirement**.
- **cal-068-strong** "Excellent communication skills for collaboration" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Senior Backend Engineer" ladder 0.00 / words 0.00 / cosine 0.297 -> run1 score - (route semantic); class **ontology-id-unreachable**.

- **cal-092-strong** "ability to work onsite in Austin, TX" (w 1, years -): seeds none; strongest point "Embedded Software Engineer" ladder 0.00 / words 0.00 / cosine 0.333 -> run1 score - (route semantic); class **phrase-no-reach**.

- **cal-067-strong** "Expected graduation between Fall 2027 and Summer 2028" (w 1, years -): seeds none; strongest point "PhD Candidate in Robotics" ladder 0.00 / words 0.00 / cosine 0.358 -> run1 score - (route semantic); class **phrase-no-reach**.
- **cal-067-strong** "Willing to relocate to Pittsburgh, PA for the internship durat" (w 1, years -): seeds none; strongest point "Data Science Intern" ladder 0.00 / words 0.00 / cosine 0.327 -> run1 score - (route semantic); class **phrase-no-reach**.

- **cal-014-strong** "strong problem-solving skills" (w 0.8, years -): seeds none; strongest point "Fullstack Software Engineer" ladder 0.00 / words 0.00 / cosine 0.279 -> run1 score - (route semantic); class **phrase-no-reach**.

- **cal-111-strong-2** "Strong analytical skills synthesizing qualitative and quantita" (w 0.9, years -): seeds finder:esco:skill/4339176e3acd, finder:esco:skill/7ee4c2eab349; strongest point "Product Manager" ladder 0.00 / words 0.00 / cosine 0.406 -> run1 score - (route semantic); class **ontology-id-unreachable**.
- **cal-111-strong-2** "identity and access management" (w 0.8, years 1): seeds finder:esco:skill/3d03c40c1b83, specVocab:identity and access management->identity and access management; strongest point "Associate Product Manager" ladder 0.00 / words 0.00 / cosine 0.381 -> run1 score - (route semantic); class **seed-unreachable**.

- **cal-037-strong-2** "Strong coding and software design skills" (w 1, years -): seeds finder:esco:skill/89f6560b2194; strongest point "Software Engineer" ladder 0.00 / words 0.00 / cosine 0.366 -> run1 score - (route semantic); class **ontology-id-unreachable**.





- **cal-100-strong** "Demonstrated ownership mindset with commitment to high-quality" (w 0.8, years -): seeds none; strongest point "Product Manager, Observabili" ladder 0.00 / words 0.00 / cosine 0.352 -> run1 score - (route semantic); class **phrase-no-reach**.



- **cal-001-strong-2** "Solid Linux system programming skills" (w 1, years -): seeds finder:linux, specVocab:Linux system programming->linux system programming; strongest point "Backend Software Engineer" ladder 0.00 / words 0.00 / cosine 0.418 -> run1 score - (route semantic); class **seed-unreachable**.

- **fb-002-strong** "A track record of shipping reliable software" (w 0.8, years -): seeds none; strongest point "Senior Full Stack Engineer" ladder 0.00 / words 0.00 / cosine 0.421 -> run1 score 0.48 (route semantic); class **phrase-semantic-margin**.
- **fb-002-strong** "Strong written and verbal communication skills" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Senior Full Stack Engineer" ladder 0.00 / words 0.00 / cosine 0.294 -> run1 score 0.12 (route semantic); class **ontology-id-unreachable**.

- **fb-004-strong** "Comfortable partnering directly with engineering and design" (w 0.7, years -): seeds finder:esco:skill/b8ac179c4a29; strongest point "Technical Product Manager" ladder 0.00 / words 0.00 / cosine 0.412 -> run1 score 0.39 (route semantic); class **ontology-id-unreachable**.

- **fb-007-strong** "5+ years operating production systems" (w 1, years 5): seeds none; strongest point "Site Reliability Engineer" ladder 0.00 / words 0.00 / cosine 0.366 -> run1 score 0.18 (route semantic); class **phrase-no-reach**.
- **fb-007-strong** "Track record of improving reliability after incidents" (w 0.8, years -): seeds none; strongest point "Site Reliability Engineer" ladder 0.00 / words 0.00 / cosine 0.325 -> run1 score 0.21 (route semantic); class **phrase-no-reach**.

- **fb-008-strong** "Strong communication to non-technical partners" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Data Scientist" ladder 0.00 / words 0.00 / cosine 0.261 -> run1 score 0.03 (route semantic); class **ontology-id-unreachable**.

- **fb-013-strong** "6+ years in infrastructure engineering" (w 1, years 6): seeds finder:esco:skill/b8ac179c4a29; strongest point "Platform Engineer" ladder 0.00 / words 0.00 / cosine 0.379 -> run1 score 0.20 (route semantic); class **ontology-id-unreachable**.
- **fb-013-strong** "You have woken up for on-call pages and made the system better" (w 0.8, years -): seeds finder:site reliability engineering, finder:esco:skill/b8df16896763; strongest point "DevOps Engineer" ladder 0.25 / words 0.00 / cosine 0.357 -> run1 score 0.26 (route semantic); class **phrase-no-reach**.

- **fb-016-strong** "Excellent written and verbal communication" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Account Executive" ladder 0.00 / words 0.00 / cosine 0.280 -> run1 score 0.06 (route semantic); class **ontology-id-unreachable**.

- **fb-021-strong** "Comfortable partnering directly with engineering and design" (w 0.7, years -): seeds finder:esco:skill/b8ac179c4a29; strongest point "Senior Product Manager" ladder 0.00 / words 0.00 / cosine 0.426 -> run1 score 0.50 (route semantic); class **ontology-id-unreachable**.

- **fb-003-weak** "6+ years building production frontend applications" (w 1, years 6): seeds none; strongest point "Campus dining app" ladder 0.00 / words 0.00 / cosine 0.465 -> run1 score 0.32 (route semantic); class **years-not-reflected**.
- **fb-003-weak** "Experience owning a design system or shared component library" (w 0.8, years -): seeds none; strongest point "Campus dining app" ladder 0.00 / words 0.00 / cosine 0.354 -> run1 score 0.27 (route semantic); class **phrase-no-reach**.
- **fb-003-weak** "Experience mentoring mid-level engineers" (w 0.7, years -): seeds finder:leadership; strongest point "B.A. Cognitive Science" ladder 0.00 / words 0.00 / cosine 0.287 -> run1 score 0.09 (route semantic); class **seed-unreachable**.

- **fb-018-weak** "3+ years in FP&A, accounting, or corporate finance" (w 1, years 3): seeds finder:esco:skill/ecc18804a466; strongest point "Assistant Buyer" ladder 0.00 / words 0.00 / cosine 0.343 -> run1 score 0.14 (route semantic); class **ontology-id-unreachable**.
- **fb-018-weak** "Comfortable presenting financial results to leadership" (w 0.7, years -): seeds none; strongest point "Assistant Buyer" ladder 0.00 / words 0.00 / cosine 0.277 -> run1 score 0.07 (route semantic); class **phrase-no-reach**.

## Root-cause classes seen in these pairs

| class | pairs |
|---|--:|
| ontology-id-unreachable | 10 pairs of 23 |
| phrase-no-reach | 8 pairs of 23 |
| title-family-misread | 4 pairs of 23 |
| seed-unreachable | 4 pairs of 23 |
| skills-list-requirement | 1 pairs of 23 |
| phrase-semantic-margin | 1 pairs of 23 |
| years-not-reflected | 1 pairs of 23 |

## Spec re-reads (did understand.job capture the requirement at all?)

| pair | requirements captured on re-read | missed by the re-read |
|---|--:|---|
| fb-002-strong | 3/4 | A track record of shipping reliable software |
| fb-004-strong | 4/4 | - |
| fb-013-strong | 3/4 | You have woken up for on-call pages and made the system better afterwards |
| fb-017-strong | 4/4 | - |

## Distributions read off the traced rows

- Cosine between requirement text and the best career-point embedding, where the row is evidenced vs missed: seen in score-trace.json (rows[].points[].sim).
- Median true-evidence cosine vs median false-credit cosine (all labelled rows): on the hand set. See scripts/eval/results/score-trace.json and the report prose.

## Reading this trace (corrected population, after the B2 relabel)

Same tracer, corrected world: the selection reads the relabelled fixture and `calibration-scores-run2.json`,
point skills are canonicalized as production does, and lapsed credentials no longer masquerade as covered
musts. Of the calibration set's 13 below-floor strongs the cap is driven by phrase-reach rows (cal-092,
cal-067, cal-014, cal-100), seed/ontology reach (cal-111 "identity and access management", cal-037, and the
CSPO row of cal-124's rebuild), one bare-skills row where the checker accepts point text the scorer cannot
use (cal-068, "Go", w 0.8, cov 0), and four uncapped lows in the plain coverage path (cal-003, cal-050,
cal-123, cal-001-strong-2). cal-124 itself is the title-family misread (alignment ~0.1 on a
domain-tailed title) - not cap-driven, the loss is alignment and lane placement. This is the residual
scorer-error budget Phase 2 has to close, on top of the hand set in `docs/eval/score-root-cause-m1.md`.
The mechanism classes and their file:line owners live in `docs/eval/score-root-cause-m1.md`; what changed
here is the population: 13 of 127 calibration strongs (10%), against 23 of 106 (22%) before the relabel,
and the label-side share (skills-list musts, expired credentials) is gone.
