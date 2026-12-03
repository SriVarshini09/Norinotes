# Scoring misses traced end to end (run m1)

Generated 2026-12-03T06:39:05.324Z by scripts/eval/score-trace.mts over 32 representative failing pairs: 23 of the calibration set's below-floor strongs (one per role family, lowest fits first) and 9 pairs the fit-benchmark run-1 audit named. Recomputed live with the scorer exactly as main ships it; embeddings only (plus 4 spec re-reads). Raw facts: scripts/eval/results/score-trace.json.

## Pair traces

| pair | label | run1 fit/cal | classes | title families | capped by |
|---|---|---|---|---|---|
| cal-124-strong | strong | 0.04 | title-family-misread | sales vs product | - |
| cal-003-strong | strong | 0.20 | seed-unreachable | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:general | Python (w 0.8, cov 0) |
| cal-137-strong | strong | 0.22 | seed-unreachable, skills-list-requirement | software_engineering:backend vs software_engineering:backend, software_engineering:general | Go (w 0.8, cov 0) |
| cal-043-strong | strong | 0.27 | seed-unreachable, skills-list-requirement | software_engineering:backend vs software_engineering:backend | Go (w 0.8, cov 0) |
| cal-134-strong | strong | 0.28 | - | software_engineering:data_ml vs software_engineering:data_ml, software_engineering:general | Valid Professional Engineer (PE) l (w 0.9, cov 0) |
| cal-068-strong | strong | 0.33 | skills-list-requirement, ontology-id-unreachable | software_engineering:security vs software_engineering:backend, software_engineering:security | Go (w 0.8, cov 0) |
| cal-136-strong | strong | 0.33 | seed-unreachable | software_engineering:data_ml vs software_engineering:data_ml, software_engineering:infrastructure | A* (w 0.8, cov 0) |
| cal-129-strong | strong | 0.36 | - | sales vs sales | valid PMP certification (w 0.7, cov 0) |
| cal-090-strong | strong | 0.36 | skills-list-requirement | software_engineering:backend vs software_engineering:backend, software_engineering:general | Go (w 0.8, cov 0) |
| cal-092-strong | strong | 0.38 | phrase-no-reach | software_engineering:infrastructure vs software_engineering:general, software_engineering:infrastructure | ability to work onsite in Austin,  (w 1, cov 0.04) |
| cal-067-strong | strong | 0.40 | phrase-no-reach | data_analysis:science vs data_analysis:science, unknown | Willing to relocate to Pittsburgh, (w 1, cov 0.094) |
| cal-014-strong | strong | 0.41 | phrase-no-reach | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:backend | strong problem-solving skills (w 0.8, cov 0) |
| cal-141-strong | strong | 0.41 | - | software_engineering:full_stack vs software_engineering:backend, software_engineering:full_stack | Certified Kubernetes Administrator (w 0.8, cov 0) |
| cal-093-strong | strong | 0.42 | years-not-reflected, skills-list-requirement | software_engineering:general vs software_engineering:general, software_engineering:infrastructure | Go (w 0.8, cov 0) |
| cal-050-strong | strong | 0.42 | - | software_engineering:full_stack vs software_engineering:full_stack, software_engineering:general | - |
| cal-056-strong | strong | 0.44 | skills-list-requirement | data_analysis:science vs data_analysis:science | R (w 0.8, cov 0) |
| cal-086-strong | strong | 0.44 | skills-list-requirement | software_engineering:infrastructure vs software_engineering:infrastructure, software_engineering:backend | Go (w 0.8, cov 0) |
| cal-139-strong | strong | 0.44 | seed-unreachable | software_engineering:infrastructure vs software_engineering:general, software_engineering:infrastructure | experience with gRPC-based service (w 0.8, cov 0) |
| cal-120-strong | strong | 0.46 | - | product vs product | Product Management Professional (P (w 1, cov 0.08) |
| cal-140-strong | strong | 0.51 | years-not-reflected | software_engineering:general vs software_engineering:general, software_engineering:infrastructure | Possession of CISSP certification  (w 0.6, cov 0) |
| cal-100-strong | strong | 0.51 | phrase-no-reach | product vs product | Demonstrated ownership mindset wit (w 0.8, cov 0.126) |
| cal-123-strong | strong | 0.52 | - | software_engineering:general vs software_engineering:general, software_engineering:backend | - |
| cal-094-strong | strong | 0.58 | - | software_engineering:full_stack vs software_engineering:backend, software_engineering:full_stack | - |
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



- **cal-003-strong** "Python" (w 0.8, years 1): seeds finder:python, specVocab:Python->python; strongest point "Junior Fullstack Software En" ladder 0.00 / words 0.00 / cosine 0.195 -> run1 score - (route none); class **seed-unreachable**.

- **cal-137-strong** "Proficiency in interpreted language (Python or Ruby)" (w 1, years -): seeds finder:python, finder:esco:skill/b6f26b503914; strongest point "Senior Backend Engineer" ladder 0.00 / words 0.00 / cosine 0.351 -> run1 score - (route semantic); class **seed-unreachable**.
- **cal-137-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Senior Backend Engineer" ladder 0.00 / words 0.00 / cosine 0.216 -> run1 score - (route none); class **skills-list-requirement**.

- **cal-043-strong** "Proficiency in interpreted languages like Python or Ruby" (w 0.9, years -): seeds finder:python, finder:ruby; strongest point "Backend Software Engineer" ladder 0.00 / words 0.00 / cosine 0.379 -> run1 score - (route semantic); class **seed-unreachable**.
- **cal-043-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Backend Software Engineer" ladder 0.00 / words 0.00 / cosine 0.180 -> run1 score - (route none); class **skills-list-requirement**.



- **cal-068-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Senior Backend Engineer, Sec" ladder 0.00 / words 0.00 / cosine 0.185 -> run1 score - (route none); class **skills-list-requirement**.
- **cal-068-strong** "Excellent communication skills for collaboration" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Senior Backend Engineer" ladder 0.00 / words 0.00 / cosine 0.297 -> run1 score - (route semantic); class **ontology-id-unreachable**.

- **cal-136-strong** "A*" (w 0.8, years 1): seeds specVocab:A*->a*; strongest point "Machine Learning Engineer" ladder 0.00 / words 0.00 / cosine 0.344 -> run1 score - (route semantic); class **seed-unreachable**.



- **cal-090-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Software Engineer" ladder 0.00 / words 0.00 / cosine 0.218 -> run1 score - (route none); class **skills-list-requirement**.

- **cal-092-strong** "ability to work onsite in Austin, TX" (w 1, years -): seeds none; strongest point "Embedded Software Engineer" ladder 0.00 / words 0.00 / cosine 0.333 -> run1 score - (route semantic); class **phrase-no-reach**.

- **cal-067-strong** "Expected graduation between Fall 2027 and Summer 2028" (w 1, years -): seeds none; strongest point "PhD Candidate in Robotics" ladder 0.00 / words 0.00 / cosine 0.358 -> run1 score - (route semantic); class **phrase-no-reach**.
- **cal-067-strong** "Willing to relocate to Pittsburgh, PA for the internship durat" (w 1, years -): seeds none; strongest point "Data Science Intern" ladder 0.00 / words 0.00 / cosine 0.328 -> run1 score - (route semantic); class **phrase-no-reach**.

- **cal-014-strong** "strong problem-solving skills" (w 0.8, years -): seeds none; strongest point "Fullstack Software Engineer" ladder 0.00 / words 0.00 / cosine 0.279 -> run1 score - (route semantic); class **phrase-no-reach**.



- **cal-093-strong** "5+ years of professional software engineering experience" (w 1, years 5): seeds finder:esco:skill/b8ac179c4a29; strongest point "Senior Software Engineer, Ba" ladder 0.00 / words 0.65 / cosine 0.435 -> run1 score - (route words); class **years-not-reflected**.
- **cal-093-strong** "Go" (w 0.8, years 5): seeds specVocab:Go->go; strongest point "Senior Software Engineer, Ba" ladder 0.00 / words 0.00 / cosine 0.254 -> run1 score - (route semantic); class **skills-list-requirement**.
- **cal-093-strong** "Excellent problem-solving skills and attention to detail" (w 0.7, years -): seeds none; strongest point "Senior Software Engineer, Ba" ladder 0.00 / words 0.00 / cosine 0.372 -> run1 score - (route semantic); class **phrase-no-reach**.



- **cal-056-strong** "R" (w 0.8, years 3): seeds specVocab:R->r; strongest point "Data Analyst" ladder 0.00 / words 0.00 / cosine 0.280 -> run1 score - (route none); class **skills-list-requirement**.

- **cal-086-strong** "Go" (w 0.8, years 4): seeds specVocab:Go->go; strongest point "Backend Engineer" ladder 0.00 / words 0.00 / cosine 0.168 -> run1 score - (route none); class **skills-list-requirement**.

- **cal-139-strong** "experience with gRPC-based services" (w 0.8, years 1): seeds finder:grpc, specVocab:gRPC->grpc; strongest point "Firmware Engineer" ladder 0.00 / words 0.00 / cosine 0.285 -> run1 score - (route semantic); class **seed-unreachable**.



- **cal-140-strong** "6+ years of professional software engineering experience" (w 1, years 6): seeds finder:esco:skill/b8ac179c4a29; strongest point "Software Engineer" ladder 0.00 / words 0.65 / cosine 0.373 -> run1 score - (route semantic); class **years-not-reflected**.

- **cal-100-strong** "Demonstrated ownership mindset with commitment to high-quality" (w 0.8, years -): seeds none; strongest point "Product Manager, Observabili" ladder 0.00 / words 0.00 / cosine 0.352 -> run1 score - (route semantic); class **phrase-no-reach**.





- **fb-002-strong** "A track record of shipping reliable software" (w 0.8, years -): seeds none; strongest point "Senior Full Stack Engineer" ladder 0.00 / words 0.00 / cosine 0.421 -> run1 score 0.48 (route semantic); class **phrase-semantic-margin**.
- **fb-002-strong** "Strong written and verbal communication skills" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Senior Full Stack Engineer" ladder 0.00 / words 0.00 / cosine 0.294 -> run1 score 0.12 (route semantic); class **ontology-id-unreachable**.

- **fb-004-strong** "Comfortable partnering directly with engineering and design" (w 0.7, years -): seeds finder:esco:skill/b8ac179c4a29; strongest point "Technical Product Manager" ladder 0.00 / words 0.00 / cosine 0.412 -> run1 score 0.39 (route semantic); class **ontology-id-unreachable**.

- **fb-007-strong** "5+ years operating production systems" (w 1, years 5): seeds none; strongest point "Site Reliability Engineer" ladder 0.00 / words 0.00 / cosine 0.366 -> run1 score 0.18 (route semantic); class **phrase-no-reach**.
- **fb-007-strong** "Track record of improving reliability after incidents" (w 0.8, years -): seeds none; strongest point "Site Reliability Engineer" ladder 0.00 / words 0.00 / cosine 0.325 -> run1 score 0.21 (route semantic); class **phrase-no-reach**.

- **fb-008-strong** "Strong communication to non-technical partners" (w 0.7, years -): seeds finder:esco:skill/15d76317c71a; strongest point "Data Scientist" ladder 0.00 / words 0.00 / cosine 0.261 -> run1 score 0.03 (route semantic); class **ontology-id-unreachable**.

- **fb-013-strong** "6+ years in infrastructure engineering" (w 1, years 6): seeds finder:esco:skill/b8ac179c4a29; strongest point "Platform Engineer" ladder 0.00 / words 0.00 / cosine 0.379 -> run1 score 0.20 (route semantic); class **ontology-id-unreachable**.
- **fb-013-strong** "You have woken up for on-call pages and made the system better" (w 0.8, years -): seeds finder:site reliability engineering, finder:esco:skill/b8df16896763; strongest point "DevOps Engineer" ladder 0.25 / words 0.00 / cosine 0.356 -> run1 score 0.26 (route semantic); class **phrase-no-reach**.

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
| phrase-no-reach | 9 pairs of 32 |
| ontology-id-unreachable | 8 pairs of 32 |
| skills-list-requirement | 7 pairs of 32 |
| seed-unreachable | 6 pairs of 32 |
| title-family-misread | 3 pairs of 32 |
| years-not-reflected | 3 pairs of 32 |
| phrase-semantic-margin | 1 pairs of 32 |

## Spec re-reads (did understand.job capture the requirement at all?)

| pair | requirements captured on re-read | missed by the re-read |
|---|--:|---|
| fb-002-strong | 3/4 | A track record of shipping reliable software |
| fb-004-strong | 4/4 | - |
| fb-013-strong | 2/4 | You have woken up for on-call pages and made the system better afterwards; Deep experience with CI/CD pipelines and GitHub Actions |
| fb-017-strong | 4/4 | - |

## Distributions read off the traced rows

On the hand set (labelled strongs only, every must-have row that has any point cosine): rows the scorer
evidences (rescored >= 0.5) have median best cosine **0.498** (n 20); rows it misses have median **0.361**
(n 10). `similarityToRelevance` (packages/match/src/fit.ts, EMBED_FLOOR 0.25 -> EMBED_FULL 0.55, capped at
0.85) maps those medians to relevance 0.70 and 0.31, and the LACKING bar at 0.5 relevance sits near a raw
cosine of 0.43 - barely below the evidenced median. Separation exists but overlaps, so a single cosine bar
would mislabel rows in both directions; routes, not a threshold move, are where the reach has to come from.

## How this trace was produced (and what the first attempt got wrong)

The tracer replays `scoreFit` exactly as shipped, on the same specs, points and embeddings run 1 scored,
and re-derives every stage between the posting text and the must-have cap. The first replay had a defect
worth recording: it passed the fixture points through with `embedding: null` - only the requirement vectors
were populated - which silently killed the semantic route (`matchPoint` requires `p.embedding`,
packages/match/src/fit.ts) in every traced pair and produced impossible cap drivers, rows scored 0 whose
best point cosine was 0.7-0.9. Production always populates point embeddings (packages/match/src/profile.ts,
loadMatchProfile), and run 1's own harness embedded its points (scripts/eval/calibration-score.mts: the
calibration set was scored correctly), so run 1's published numbers stand. After attaching the cached point
embeddings the replay agrees with run 1 and the class evidence below is production-faithful. Lesson:
any replay that bypasses `loadMatchProfile` must reconstruct point embeddings or its conclusions are wrong
in exactly the cases that matter.

## Cap drivers

The cap arithmetic itself was verified line by line against `scoreFit`: cap = 0.3 + 0.7 x min over lacking
must-haves (coverage < 0.35) of (1 - weight x (1 - cov/0.35)). It does what the code says; the question is
always which row wins. The class of that winning row across the 32 traced pairs:

| cap-driver class | all pairs | calibration strongs (of 23) | hand strongs (of 7) | hand weaks (of 2) |
|---|--:|--:|--:|--:|
| skills-list-requirement | 7 | 7 | 0 | 0 |
| expired-credential (see below) | 5 | 5 | 0 | 0 |
| phrase-no-reach | 5 | 4 | 1 | 0 |
| ontology-id-unreachable | 5 | 0 | 4 | 1 |
| seed-unreachable | 4 | 3 | 0 | 1 |
| (not cap-driven: alignment or plain low coverage) | 6 | 4 | 2 | 0 |

`phrase-semantic-margin` (1 pair, fb-002) and `years-not-reflected` (3 pairs) never drive a cap; they
co-occur with other causes and are secondary.

## The two benchmark-side causes (12 of 23 below-floor calibration strongs)

**1. Skills-list requirements the labels never audited - 7 pairs (30% of 23).**
`buildRequirements` (packages/match/src/fit.ts) turns every `spec.skills` entry with `required: true` into
its own must-have at weight 0.8, seeded by the skill map. The calibration builder
(scripts/eval/calibration-build.mts) decided the "strong" label by auditing only the spec's `mustHaves`
texts, so a posting whose must-haves the candidate fully covers but whose skills list requires "Go", "R" or
"Python" that the candidate never shows gets labelled strong and scored low: cov 0 on a 0.8-weight must
caps the fit at 0.44 regardless of everything else (cal-137, cal-043, cal-068, cal-090, cal-093 cap on
"Go"; cal-056 on "R"; cal-003 on "Python"). These rows are real requirements bar-for-bar identical to what
production scores - the scorer is not wrong to enforce them; the label is blind to them. Owner: the
calibration map, not the scorer.

**2. Expired-credential labels - 5 pairs (22% of 23).**
cal-134 (PE licence, expired 2018), cal-129 and cal-120 (PMP, expired 2017-2018), cal-141 (CKA, expired
2021) and cal-140 (CISSP, expired 2018) all hold the named credential as a career point - the requirement
text and the point cosine at 0.65-0.89 - but the point is a certification of kind "certification" whose
endDate is years before the scoring clock. `scoreRequirement` correctly skips inactive certification points
and treats the must as unmet (cov ~0); the cap lands at 0.37-0.58. The scorer is behaving exactly as its
design says ("an expired one is missing", packages/match/src/fit.ts certification block); the "strong"
label wrongly counts a lapsed licence as covering the must. Owner: the calibration map. Phase 2 should
either refresh those point end dates in the fixture or downgrade those five labels.

With the two benchmark-side causes removed, the scorer's true below-floor error on the calibration set is
at most 11 of 23 (48%), not the 22%-below-floor headline run 1 published.

## The scorer-side causes

**Title family misread - 3 pairs, 2 of them the two worst fits in the whole set (cal-124 0.04,
fb-004 0.03, fb-021 0.04).** Postings whose titles carry a product/domain tail ("... , AI-Driven Sales
...") classify into the tail family; `titleAlignment` returns 0.1-0.2 and nothing is capped - the loss is
the alignment component plus lane placement itself (`titleMatches` fails). Every other traced pair is
on-lane; only fb-018-weak is not, so the lane prefilter is not eating qualified candidates. Owner:
packages/match/src/roles.ts (RULES precedence) and titleMatching in alignment.

**Phrase reach - 5 cap drivers across both sets.** Requirement texts like "strong problem-solving skills"
(cal-014), "ability to work onsite in Austin, TX" (cal-092), "Willing to relocate to Pittsburgh, PA"
(cal-067), "Demonstrated ownership mindset" (cal-100) and "5+ years operating production systems" (fb-007)
reach the best evidence point at cosine 0.2-0.4 and relation 0; `wordRelevance`'s gate (matched >= 2 and
share >= 0.5, fit.ts wordRelevance) needs half the requirement's content words inside one point, which
policy, location and behavioural phrases structurally never satisfy. Two sub-cases are visible in the
traced rows: genuine behavioural soft-musts where the honest score is partial, and mechanical facts
(location, graduation window) that need a different requirement kind rather than a bigger threshold. Owner:
packages/match/src/fit.ts `wordRelevance`/requirement-kind handling and the seeding that precedes it
(findSkillsInText returns nothing to latch onto for such rows).

**Ontology-id reach - 5 cap drivers, 4 of them hand-set strongs (fb-002, fb-008, fb-013, fb-016; plus
fb-018-weak).** These requirements DO seed - to ESCO/O*NET ids ("Comfortable building relationships with
VP and C-level buyers", "Strong written and verbal communication", "6+ years in infrastructure
engineering", "3+ years in FP&A...") - and the id route then matches almost nothing in the career points,
while the resume or point text plainly speaks to the phrase (cosines 0.3-0.6 that the mapping puts at
relevance 0.3-0.6, some just under the bar). The seed path converts a phrase into ontology ids and then
cannot reach evidence that a phrase-to-text comparison would. Owner: packages/match/src/ontology.ts +
the seeding/route ordering in fit.ts (`matchPoint` prefers the relation route and never falls back to
requirement-word evidence once ids exist). This is the hand set's dominant failure and it is invisible in
the calibration set.

**Seed reach - 4 cap drivers (cal-003 "Python", cal-136 "A*", cal-139 "gRPC-based services", fb-003-weak
mentoring).** Requirements whose `findSkillsInText` seeds exist in the map but match no point, or (A*,
gRPC) seed poorly. Overlaps with class 1 where the same rows are bare skills-list names; vocabulary
additions (A* in graph-theory contexts, gRPC) are cheap but these are also honest "does not have it"
cases a labeler must confirm.

## Per-hypothesis verdicts

- (a) alias and vocabulary gaps: **Not a major driver.** findSkillsInText
  seeded the sampled musts sensibly, no phantom product seeds appeared in any traced pair, and the #97
  guard (bare "developer" as GENERIC_TECH_WORDS) is working; the skills-list class is a separate
  mechanism, not the #97 regression.
- (b) phrase-to-evidence comparison: **Confirmed** - 5 cap drivers (see phrase reach above).
- (c) ESCO/O*NET mapping misses: **Confirmed** - 5 cap drivers concentrated on the hand set (see
  ontology-id reach above).
- (d) cap arithmetic overweighting: **Not confirmed as arithmetic** - the formula is exactly as designed
  and every cap is traceable to one governing row; where it bites too hard the row set is wrong
  (skills-list entries, expired credentials), not the formula.
- (e) title/family classifier: **Confirmed** for 3 pairs including the two worst fits (see above).
- (f) embedding quality: **Measured, secondary** - evidenced median 0.498 vs missed 0.361 with overlap;
  only 1 pair's loss is attributable to the margin itself.
- (g) spec extraction quality: **Modest, real** - the re-read probe reproduced run 1's spec except
  fb-013, which missed 2 of 4 musts (on-call history, CI/CD and GitHub Actions). fb-002 3/4 (missed
  "A track record of shipping reliable software"), fb-004 and fb-017 4/4. The scored run always used
  run 1's spec, so this did not corrupt any traced score; it flags understand.job variance on soft musts.
- (h) lane/prefilter losses: **Not a factor** - all below-floor strongs are on-lane; the only off-lane
  pair is a labelled weak.

## What Phase 2 should build on

1. Fix the benchmark first: the calibration builder must audit the same requirement set the scorer sees -
   must-have texts AND required skills-list entries - and encode credential expiry. Otherwise every future
   number overstates scorer error. Included in that: re-check the five expired-credential labels.
2. Only then rescore against the corrected labels and treat the remaining below-floor strongs as the real
   scorer error budget (upper bound measured here: 11 of 23, of which 7 cap drivers are phrase/seed/ontology
   reach and 3-4 are title alignment).
3. Scorer changes by class, each gated by the same benchmark: requirement-kind classification for
   location/graduation/behaviour musts; a phrase-to-text fallback when the seeded id route comes up empty;
   small vocabulary additions (A*, gRPC); and the roles.ts title precedence fix. The cap arithmetic, the
   0.6 lane floor and the calibration mapping itself stay as they are until the corrected-label rerun says
   otherwise.

## Status after the B2 relabel (December 2026)

The label-side causes this trace isolated were fixed in `scripts/eval/calibration-build.mts` and the
fixture was re-audited and re-scored; see `docs/eval/calibration-run2.md` and
`docs/eval/score-root-cause-m2.md` for the corrected population. What moved:

- Calibration strongs below the raw 0.6 lane floor: **23/106 (22%) before, 13/127 (10%) after**. The four
  expired-credential postings (PE, PMP x2, CKR/CKA, CISSP) and the skills-list caps ("Go", "R") no longer
  mislabel candidates or cap scorings; their postings now field checked-strongs at 0.70-0.86.
- Both eval harnesses now canonicalize point skills as `loadMatchProfile` does, removing the raw-spelling
  blind spot in every seeded route.
- The remaining 13 are all scorer-side, and they are the Phase-2 scope: title-family misreads (cal-124),
  phrase-reach musts (cal-092, cal-067, cal-014, cal-100), seed/ontology reach (cal-111, cal-037), one
  bare-skills text-vs-skill divergence (cal-068), and four uncapped coverage-path lows.

One correction to this trace's class (c): NORI-38 found the bare-alias bug (a title like "Oracle SQL
Developer" seeding the generic "developer") was live in matching since PR #90, not just in widening - the
PR #97 guard covers it, and PR #100 may therefore be redundant; that verification belongs to NORI-38. No
traced pair in this investigation reproduced the bug (no phantom product seeds appeared), which is
consistent with the guard being active on main.
