# Handover: the scoring story

How job-to-person fit scoring got from "nothing reaches the shortlist" to a calibrated floor, and
what is still open. Everything here is reproducible from committed benchmarks: scripts in
`scripts/eval/`, results (scores, spend ledgers) committed in `scripts/eval/results/`, writeups in
`docs/eval/`. Start with `docs/eval/README.md` for the run conventions.

## What was broken

The shortlist floor is 0.6 (`DEFAULT_MIN_FIT`) and the apply decision reads it too. In December 2026
three problems stacked up:

1. **With real specs, real postings scored 0.20–0.44 on-lane** — the decision was inert by
   calibration, not construction (the keyed cross-ATS verification run, NORI-27): nothing could ever
   be sent because everything sat under the floor.
2. **The label-level bench said 22% below-floor failures; the truth was fewer and different.** The
   first root-cause pass (PR #102, `scripts/eval/score-trace.mts`, the replay tracer) found that of 23
   below-floor "strong" calibration rows, 12 were *benchmark* errors: 7 capped by required
   skill-list entries ("Go", "R", "Python") the label builder never audited, 5 by expired
   certifications (PE, PMP, CKA, CISSP) that labels counted as evidence while the scorer correctly
   skips them. Two generations of conclusions were later also invalidated by a fixture-vs-production
   gap: the harnesses canonicalised point skills differently from production `loadMatchProfile`
   ("Go" vs "go" scored 0 on seeded routes in every prior scoring).
3. **Scorer-side cap drivers**, in order: phrase reach 5 (descriptive must-haves whose evidence gate
   was unsatisfiable for location/graduation/behaviour requirements), ontology-id reach 5 (ESCO/O*NET-
   seeded requirements reached nothing while point-text cosines sat 0.3–0.6), seed reach 4, title-
   family misreads 3 (the two worst fits in the set, 0.03–0.04, were compound titles classified into
   their product tail — "AI-Driven Sales Solutions" scored as sales, matching the earlier NORI-27
   finding).

## What was fixed, PR by PR

Order matters: labels first, then scorers, then calibration. (Crew PRs; squash-merged to main unless
noted.)

| Problem | Fix | PR |
|---|---|---|
| Calibration set + diagnosis: where 0.6 actually sits | Labelled fixture (106 postings, 318 pairs), real-pipeline scaling, the Platt-sigmoid monotone map per family pool (`packages/match/src/calibration.ts`) | #91, #92, #94 (NORI-32) |
| Skill ontology seeds trustworthy at all | ESCO + O*NET import and crosswalk, alias tables; the bare-alias O*NET bug that capped "…Developer" specs at 0.3 | #97 (and NORI-33) |
| Root-cause instrumentation | `scripts/eval/score-trace.mts` + `docs/eval/score-root-cause-m1.md`/`m2.md`: replay `scoreFit` exactly as shipped, per-row routes/cosines/caps | #102 |
| Diagnostic-label errors | Honest calibration labels: the checker audits the scorer's full must-have row set (skill-list entries included), expired/pending certs are non-evidence, harnesses canonicalise like production; corrected baseline 23/106 → **13/127** below-floor strongs | #104 |
| Phrase reach, ontology-id reach, title family | Evidence-path rescope (the withdrawn years-ratio idea deliberately left out): key-phrase/noun-anchor evidence path with a steeper semantic ramp as the fallback for every ontology-id requirement, and the title-family head-noun fix in `roles.ts` | #105 |
| Rows stranded by the floor that are still good | The wide funnel: a second look with measured softeners (tenure-within-a-year tenure musts, one-level seniority) saves under-floor rows as shortlist status `maybe` for the person — production gating unchanged (`soften` arg defaults off) | #106 (NORI-39) |

The two-vector / recency-weighted profile vector was **built, measured, and rejected** (PR #103,
docs/eval/rank-vector-run1.md): the recent-weighted arm never beat the existing single mean vector in
any of the 16 settings tested (96.4% vs 94.0% pairwise ordering accuracy; best cell 96.2%); the
implementation is preserved on branch `capy/two-vector-recency` for a rerun against real-person
career data. NB: if a future rank-vector change is ever revived, give it its own rank-arm similarity,
or #96's BM25 fusion silently re-sorts the rank order away (the `similarity` field is a keyword).

## Current gate numbers

Fit benchmark run 3 (`docs/eval/fit-benchmark-run3.md`; 88 hand-labelled pairs over 22 postings, plus
the 127-pair calibration set re-scored), scored through the production path:

- Hand-labelled strongs above floor: **19/22 raw** (86%), **17/22 calibrated** (77%) — up from
  15/22 and 12/22.
- Floor as a gate (strong admitted): calibrated **precision 0.895 / recall 0.773**; raw
  0.760/0.864.
- Over-credit contained: plausibles above floor 2/22, weaks 0/22, irrelevants 0/22 (unchanged by
  #105).
- Calibration below-floor strongs **13/127** (was 23/106 before #104; the true scorer error on the
  run-1 labels was at most 11/23).
- The maybe-queue benchmark (`docs/eval/flywheel-run1.md`): all 5 below-floor hand strongs re-admitted
  on a second look, 15/20 on calibration, 0 irrelevants admitted; 82–88% strong-or-plausible
  precision among admissions — a review queue, not an apply queue, as intended.

Reproduce: `scripts/eval/calibration-build.mts` (relabel; ledger-capped model spend), then
`scripts/eval/fit-benchmark.mts` (single-embedding pass, writes `scripts/eval/results/fit-benchmark-*.json`);
`scripts/eval/score-trace.mts` explains any specific score row.

## Remaining known gaps

- **fb-002 / fb-007 / fb-013** — the three remaining below-floor hand strongs: phrase musts with a
  stated-minimum tenure the anchor path cannot size ("6+ years in X" next to strong rows). This is the
  candidate Phase-3 item; production behaviour is covered by the maybe softener meanwhile.
- The scorer's ontology seeds are ESCO/O*NET-derived; the alias/vocab gap was measured as not a major
  driver, but a rerun of `scripts/eval/rank-vector-bench.mts` (the two-vector negative) against real
  career data is still the open question if the profile vector is revisited.
- Heuristic specs (no model key) stay score-capped by quality — deliberate. With real specs the
  calibrated scale is the honest guide; without one, the pipeline stays inert and safe by design.
- The calibration fixture labels are re-derived by a deterministic check deliberately simpler than the
  scorer; any new requirement class needs the same treatment or the labels drift again.
