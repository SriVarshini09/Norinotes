# Resume parsing benchmark, run 1 (2 Dec 2026) — baseline

Code: packages/graph (extract.ts, contact.ts, heuristic.ts, certifications.ts, build.ts). Scripts:
`scripts/eval/parse-benchmark.mts`. Harness and fixtures: `packages/graph/src/benchmark/`. Raw results:
`scripts/eval/results/parse-benchmark-heuristic.json|.md`, `parse-benchmark-model.json|.md`.

This run establishes the baseline before any parser change. The benchmark is the deliverable: "better than anybody"
has to be a measurement.

## Fixtures

29 synthetic resumes, all invented people (example.com addresses, 555 phone numbers, invented employers and numbers):

- 22 plain text / Markdown: multi-page senior IC, new grad, career changer, contractor with seven short gigs,
  healthcare (nurse with licences), finance (CFA candidate), teaching, retail, restaurant, public policy, academic CV,
  seasons ("Summer 2023", "Fall 2021 - Spring 2023"), MM/YYYY and "Sept 2018" dates, overlapping and concurrent roles,
  promotions at one employer, employer-vs-product names (Google Cloud / AWS / Azure), skills only in bullets,
  certifications under the education heading, contact variants, a resume with no section headings, a dense
  one-paragraph ATS export, Markdown with links.
- 5 PDFs built in memory with positioned text (`packages/graph/src/benchmark/generate.ts`): a two-column layout, a
  two-page resume with running headers and "Page N of 2" footers, a poor text layer (glued words, no spaces), a scanned
  page with no text layer (the documented refusal), and a two-page senior resume with right-aligned dates.
- 2 DOCX built in memory: a classic bullet resume and a two-column layout table.

Ground truth (`packages/graph/src/benchmark/ground-truth.ts`) labels, per resume: every role (employer, title,
start/end at the precision stated — "YYYY-MM" or "YYYY", null end for Present), education, certifications (title,
issuer, issued/expiry), every explicitly named skill, and all ten contact fields. Implied skills are deliberately not
labelled, so a parser that infers them pays in precision; that is a measured trade, not a bug. Fixtures carry failure
class tags (dates, concurrent, employer-confusion, skills-in-bullets, education-vs-certs, contact, layout, structure,
non-tech, extraction, noise) and the harness rolls scores up per class.

Scoring: roles/education/certifications matched by greedy Dice overlap of title+employer tokens (threshold 0.5), then
field-level exact precision/recall per field; dates must match at the stated precision (a month invented where only a
year is written counts as wrong, and is also counted separately as partial); skills are set precision/recall over the
canonical skill table; contact is exact per field with light normalisation (digits for phone, host+path for URLs).
"Entity field micro-F1" pools every role/education/certification field.

## Baseline

| metric | heuristic (fallback) | model (production small tier) |
|---|---|---|
| roles gold / predicted / matched | 101 / 81 / 76 | 101 / 96 / 96 |
| roles title f1 | 0.780 | 0.944 |
| roles employer f1 | 0.793 | 0.975 |
| roles start f1 | 0.829 | 0.944 |
| roles end f1 | 0.874 | 0.959 |
| education matched (of 35) | 33 | 35 |
| certifications matched (of 35) | 32 | 34 |
| skills p / r / f1 | 0.771 / 0.915 / 0.837 | 0.488 / 0.968 / 0.649 |
| dates exact f1 | 0.882 | 0.967 |
| contact accuracy | 0.972 | 0.972 |
| entity field micro-F1 | **0.839** | **0.957** |
| entity points predicted vs gold | 151 vs 171 | 166 vs 171 |
| cost of the full 29-resume run | $0 | $0.0603 (~0.2¢ per resume) |

The model run used `gpt-4.1-mini` through the production prompt (`RESUME_SYSTEM`) and schema (`ResumeGraphSchema`) on
the same extracted text, the same path `buildCareerPoints` takes. Model spend for this whole baseline: about 6 cents.

## What the baseline shows (the fix list for the next run)

Heuristic parser, ranked by damage:

1. **Unrecognised section headings lose whole roles.** "CONTRACT WORK", "APPOINTMENTS" are not in the heading table, so
   the contractor resume scores 0/7 roles and the academic CV 0/3. The dense one-paragraph ATS export (0/4) and the
   no-sections resume (0/3) fail the same way: entries exist only inside recognised sections. This is the single
   biggest loss: 17 of the 25 missing roles.
2. **Skills named only in bullets** score 0.500 F1 heuristic (known-skill finder does run over role text, but unknown
   tools like CRRT/Impella are invisible to it), and the nurse's clinical skills score 0/2.
3. **Season dates**: "Summer 2023" loses the month (acceptable at stated precision — the label is year-level) but the
   role itself was matched 3/4 and one certification was missed on fixture 08.
4. **Employer-vs-product names**: 2/4 roles matched on fixture 10; "Google Cloud"/"AWS" suffixes confuse the
   title/org split.
5. **Two-column PDF**: 1/3 roles; the gutter detector split mid-experience so role headers landed in the right-column
   stream.
6. **Poor text layer**: 0/3 roles — glued dates ("Mar2022-Present") never match DATE_RANGE.
7. Contact: `fullName` missed on 4 fixtures (credentials-suffix names, all-caps, no-sections, dense), one location
   variant ("Houston TX" without a comma).

Model path, smaller but real:

1. **Quote verification drops true roles on Markdown**: fixture 19 scores 0/3 roles — the model's `source_quote` for
   the "### …" headers did not survive `verifiedQuote`'s token-overlap floor against the Markdown-derived text.
2. **Skills precision 0.488** — the prompt asks for skills "clearly implied", so the model emits ~2x the labelled set
   (recall 0.968). Either the prompt tightens, or the benchmark gains a second skill label tier.
3. 5 dates landed right-year-wrong-month (months invented where none was written).

## Reproducing

```
npx tsx scripts/eval/parse-benchmark.mts                 # heuristic
npx tsx scripts/eval/parse-benchmark.mts --parser model  # small model, real spend (~6 cents)
npx vitest run packages/graph/src/benchmark/harness.test.ts
```
