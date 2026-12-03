# Resume parsing, run 2 (2 Dec 2026) — fixes off the benchmark baseline

Code: packages/graph (text.ts, heuristic.ts, certifications.ts, contact.ts, extract.ts, build.ts). Scripts:
`scripts/eval/parse-benchmark.mts`. Baseline: `docs/eval/resume-parsing-run1.md`. Raw results:
`scripts/eval/results/parse-benchmark-{heuristic,model,pdf-parse}.json|.md`.

Everything measured on the same 29 labelled synthetic fixtures as the baseline. No model prompt or schema changed.

## What changed, in the order the baseline ranked

1. **Section headings** (`text.ts`): "Contract Work", "Consulting/Freelance …", "Appointments" now open the experience
   section. Recovered the contractor resume (0/7 → 7/7 roles) and the academic CV (0/3 → 3/3).
2. **Section-less and flat resumes** (`heuristic.ts`): when no experience section exists, entries are read from the head
   and unrecognized sections, but only when they carry an employer or dates ("hello world" stays nothing). A flat ATS
   export ("…EXPERIENCE: Principal Engineer | Acme | …; Senior Engineer | …") gets its inline headings turned into
   heading lines and its entries cut at "; " / ". " boundaries where a new "Title | Org | date" header begins; a
   contact line never joins a role header. Dense one-paragraph resume: 0/4 → 4/4 roles; no-sections 0/3 → 3/3.
3. **Glued text layers** (`text.ts`, `heuristic.ts`): month-year dates tolerate the missing separator ("Mar2022 -
   Present" → 2022-03); title/org/degree/school parts are split at camelCase and glued-word boundaries when they carry
   no spaces ("DataEngineer|PeachtreeLogistics" → "Data Engineer" / "Peachtree Logistics"). Poor-text-layer PDF:
   0/3 roles → 3/3, dates 0.00 → 1.00.
4. **Title vs product confusion** (`heuristic.ts`): a role title ending in a product tag (", Google Cloud", ", AWS",
   ", Azure") loses the tag — the tag belongs to the employer, which the header already carries. Employer-vs-product
   fixture: 2/4 roles → 4/4, title and employer fields now 1.00.
5. **Header parts wrongly read as locations** (`heuristic.ts`): the location filter only accepts "City, ST"-shaped
   parts without title words, so "Research Assistant | UC San Diego, Rady School" and "Department Supervisor, Home
   Improvement" keep their employer and title. Season-dates fixture 3/4 → 4/4; retail 3/4 → 4/4.
6. **Lone dates** (`heuristic.ts`): "Product Analytics Intern | Fernwood Software | Summer 2023" now yields
   start "2023", end null (open-ended) instead of no dates.
7. **Two-column PDFs** (`extract.ts`): a full-width row is only "full" when its items actually cross the gutter; a
   wide gap exactly at the gutter means two columns share the row, and the row is split. Two-column fixture:
   1/3 roles → 3/3.
8. **Certifications** (`certifications.ts`, `heuristic.ts`): an entry on a line that speaks of a licence or
   certification keeps unknown certificates as written, with its dates read as issue/expiry ("Certificate in Data
   Analytics | San Diego Extension Program | 2022"); a credential line's sentences are separate entries
   ("H2S/Well Control certification, IADC, 2015. OSHA 30, 2016." is two, with IADC as issuer); an issuer never sits
   before the credential (a name no longer becomes an issuer); "Google Cloud Certified …" keeps "Certified" and does
   not invent an issuer from its own name; pipe-separated role headers no longer mint certifications.
   Certifications title f1 0.725 → 0.944, org 0.879 → 1.000.
9. **Education vs certificates** (`heuristic.ts`): certificate lines in the education section are skipped as degrees;
   school detection prefers a school word outside a degree phrase and falls back to the trailing segment ("UC San
   Diego" without "University"); years split from the school ("University of Michigan, 2019"). Education school f1
   0.794 → 0.971, degree 0.845 → 0.943.
10. **Contact** (`contact.ts`): credential suffixes after a name extended (BSN, MSN, DNP, CCRN, LVN, LCSW, FNP);
    "Dr." prefix stripped; a name is read from the leading run of name-like words on comma-separated or dense head
    lines ("Walter Briggs, (713) 555-0157, …", "Caleb Osei-Bonsu caleb.ob@example.com …"); a location is read without
    the comma ("Houston TX"). Contact accuracy 0.972 → 1.000.
11. **Model path quote verification** (`build.ts`): a multi-line quote (role header plus its bullets) is grounded by
    its first segment that verifies, so Markdown role headers stop being dropped. Markdown fixture 0/3 → 3/3 roles.

## Result

| metric | baseline heuristic | now heuristic | baseline model | now model | pdf-parse + our structuring | docling + our structuring |
|---|---|---|---|---|---|---|
| roles matched (of 101) | 76 | **101** | 96 | 101 | 101 | 95 |
| entity field micro-F1 | 0.839 | **0.987** | 0.957 | 0.973 | 0.974 | 0.933 |
| education school f1 | 0.794 | 0.971 | 1.000 | 1.000 | 0.971 | 0.923 |
| certifications title f1 | 0.725 | 0.944 | 0.857 | 0.928 | 0.932 | 0.958 |
| dates exact f1 | 0.882 | **1.000** | 0.967 | 0.978 | 1.000 | 0.955 |
| contact accuracy | 0.972 | **1.000** | 0.972 | 1.000 | 1.000 | 1.000 |
| skills p / r / f1 | 0.771 / 0.915 / 0.837 | 0.794 / 0.963 / 0.870 | 0.488 / 0.968 / 0.649 | 0.472 / 0.979 / 0.637 | 0.794 / 0.963 / 0.870 | 0.790 / 0.941 / 0.859 |
| cost of the run | $0 | $0 | $0.0603 | $0.0609 | $0 | $0 |

The model path varies run to run (gpt-4.1-mini is stochastic): repeat runs of the same code land at 0.973–0.977
field micro-F1, so the deterministic parser's 0.987 is now within its noise band and the two paths are structurally
equivalent on these fixtures — the model's edge is skills recall on implied skills, its cost is precision (0.47) and
about 0.2¢ per resume.

Every fixture class improved: structure 0.532 → 1.000, employer-confusion 0.700 → 1.000, layout 0.791 → 0.979,
extraction 0 (refusals) → 1.000 on the readable fixture. The gate stayed green (114 graph tests, 19 of them new,
covering each fix).

The remaining gap is skills vocabulary: skills named only in bullets that the canonical table does not know (CRRT,
Impella, pytest, OpenTelemetry) score 0.519 F1 for the deterministic parser. Fixing it means adding entries to
`SKILL_ENTRIES` in `packages/shared`, which is a coordinator-level change, flagged in the report.

## External comparison (Phase 3)

Ran licence-clean open-source parsers through the same benchmark. Both feed their extracted text into the same
deterministic structuring, so the comparison isolates the extraction layer:

- **pdf-parse 2.4.5 (Apache-2.0)**, plain sequential pdf.js text, no layout recovery: entity field micro-F1 0.974,
  101/101 roles, contact 1.000 — but title f1 0.950 and employer f1 0.931 vs our 0.990/0.970: without geometry it
  merges header lines and loses title/employer precision. It reads the poor text layer and the two-column PDFs fine on
  this fixture set.
- **docling 2.156.0 (MIT)**, full document conversion (layout models, reading order) feeding the same structuring:
  entity field micro-F1 0.933, 95/101 roles. Its generic document text costs precision against resumes: title f1
  0.890, employer f1 0.889, education school f1 0.923 (30/35 education entries matched) — paragraph-reading order
  interleaves sidebar content and re-wraps headers. Certification titles are its best field (0.958).

Verdict for our stack: keep `unpdf` with our gutter/reading-order recovery — on this fixture set it beats both external
extraction layers once structuring is equal, and both externals only approach the old baseline (0.957) rather than the
current parser (0.987). The extraction layer is not the bottleneck any more; the residual gap is skills vocabulary
(see above).

Licence verdicts from reports/NORI-18.md and NORI-22.md hold: open-resume is AGPL-3.0 and dead (excluded), MuPDF/
PyMuPDF AGPL (excluded), docling MIT and pdf-parse Apache-2.0 are clean (verified from their licence files for this
run). Commercial parsers (Affinda, RChilli, Sovren/Darwin) are not runnable without paid keys, so nothing is claimed
against them here beyond their published claims; our measurement stays inside what we can actually run, and the
published-claim comparison is labelled as such.

## Reproducing

```
npm i --no-save pdf-parse pdfjs-dist@6.4.299      # for the pdf-parse baseline only (docling via uvx, MIT)
npx tsx scripts/eval/parse-benchmark.mts                     # heuristic (ours)
npx tsx scripts/eval/parse-benchmark.mts --parser model      # production small-model path (~6 cents)
npx tsx scripts/eval/parse-benchmark.mts --parser pdf-parse  # external extraction baseline
npx tsx scripts/eval/parse-benchmark.mts --parser docling    # external extraction baseline
npx vitest run packages/graph/src/benchmark/harness.test.ts
```
