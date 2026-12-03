# Eval and verification harness

Scripts that measure what Norinote actually does against live public job boards, without ever submitting an
application. The run reports in this folder (apply-run1.md, ashby-run1.md, …) were produced with them.

Everything here is dry-run only. Every script refuses to start when `ALLOW_REAL_SUBMIT` is set, rather than switching
it off: the harness measures prepare, decisions and fills up to the click, and submission is not part of what it does.
No model key is needed — without one the rule-based fallbacks answer everything, which is the mode these runs measure.

## The verification harness (`scripts/verify/`)

Used for the cross-ATS end-to-end verification (PRE-55 / NORI-26, report in the Captain drive at
`reports/NORI-26.md`). Pick fresh postings, decide on them through the real pipeline, fill them on the live page.

1. **Pick targets** — a `*-targets.mts` script reads public boards and writes a targets JSON:

   ```
   npx tsx scripts/verify/greenhouse-targets.mts [count=34] [out=greenhouse-targets.json] [--shuffle]
   ```

   Greenhouse boards from `BOARD_REGISTRY` first, then the open-ats-feed seed list, one board at a time with a 1.5 s
   gap (our User-Agent, robots.txt and Crawl-delay obeyed). Keeps postings published in the last 7 days whose location
   is US, at most 2 per company.

2. **Decide** — run the real decision pipeline (heuristic specs, `matchNewJobs`, `decideApplies`) over a targets file
   on a throwaway PGlite database, and record for every posting why it got the action it got — the decision's own
   reasons, the matcher's gate reasons, or the fit floor:

   ```
   npx tsx scripts/verify/verify-decisions.mts --system greenhouse|lever|ashby|workday|careers --targets t.json --out d.json
   ```

   Greenhouse, Lever and Ashby postings get their real description text from the same public APIs the target pickers
   read (polite gaps); Workday and careers-site targets have titles and locations only, so their specs are thinner on
   purpose.

3. **Fill live** — `scripts/eval/apply-live.mts` takes a targets file instead of the fixture manifest:

   ```
   npx tsx scripts/eval/apply-live.mts --targets t.json [--only greenhouse,lever,ashby] [--ids token-id,...]
   ```

   Prepare (schema, recipe, plan, tailored resume) and fill run for real against the live pages; the run stops before
   submit. The fictional Test Applicant is the only applicant.

The two outputs are joined by target id (`token-jobid`): `verify-decisions` says what the pipeline would do, the
apply-live run says what filling actually looks like.

## The calibration fixtures (`scripts/eval/fixtures/calibration.json`)

A synthetic, fully labelled calibration set for the fit scale (PRE-61): synthetic on-lane postings across function
families and seniority bands, each with three constructed candidates — strong, plausible, weak — as career-graph
points. Labels are re-derived by a deterministic check in the builder (exact skill coverage, years, family, level),
not by model judgement. Since PRE-66 B2 the checker audits the scorer's full must-have row set -
`buildRequirements` restricted to must-have rows, so required skills-list entries are part of every label -
treats expired or in-progress certification points as non-evidence, and requires named-credential evidence
for licence/certification musts. Rebuild with `npx tsx scripts/eval/calibration-build.mts --db <pglite dir>
` (needs a model key; spend is capped by the ledger). Re-audit an existing fixture in place - relabel
everything against the current checker, then rebuild only the slots that lost a class - with
`npx tsx scripts/eval/calibration-build.mts --topup scripts/eval/fixtures/calibration.json` (writes the
relabeled fixture before any model spend). No real posting text, company or person is stored.

Run reports: `calibration-run1.md` (the original labels, kept as history - its below-floor-strong finding
overstated scorer error because of the label gaps), `calibration-run2.md` (relabeled fixture, corrected
point-skill canonicalization, 10% below-floor residual) and `fit-benchmark-run2.md` (hand set with
canonicalized points; run1 baseline in `fit-benchmark-run1.md`), `fit-benchmark-run3.md` (the rescored
Phase-2 evidence path against that baseline). The tracer and its analysis:
`score-trace.mts` -> `score-root-cause-m1.md`, `score-root-cause-m2.md`.

## The fit benchmark (`scripts/eval/fit-benchmark.mts`)

A hand-labelled resume x posting scoring set (PRE-66): 22 fully synthetic postings with matching v1 specs and four
labelled candidates each (strong / plausible / weak / irrelevant) across the senior IC, new grad, career changer,
contractor and non-tech personas. Fixtures and labels live in `packages/match/src/benchmark/fixtures.ts`; the scoring
and metrics harness is `packages/match/src/benchmark/harness.ts` (its test runs without embeddings). The runner embeds
the requirement and point texts, runs `scoreFit` exactly as the shortlist calls it, and writes a run report with
per-class distributions, precision/recall at the lane floor, a per-failure-class breakdown and a per-requirement
evidence audit. It can also re-score `calibration.json` on the same code path as a comparison set.

```
npx tsx scripts/eval/fit-benchmark.mts                       # embeds + scores, ~0.01 USD (ledger-capped)
npx tsx scripts/eval/fit-benchmark.mts --tag run2            # writes results/fit-benchmark-run2.json + docs/eval/
npx tsx scripts/eval/fit-benchmark.mts --skip-calibration    # fast iteration on the hand set alone
```

## Older eval scripts (`scripts/eval/`)

`apply-live.mts` and the fixture-based runs predate the verify harness; `*-live.mts`/`*-targets.mts` pairs per system
(Lever, Ashby, Workday, careers-site) measure one system at a time the same way. `apply.mts` replays recorded forms.
Spend for model calls is capped by the ledger in `scripts/eval/lib/spend.ts`.
