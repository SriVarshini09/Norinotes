# Data sources

Where Nori's imported reference data comes from, and what each licence allows. Every generated data
file also carries this information in its own `provenance` block. Generated data is never hand-edited:
each source has a generator script under `packages/graph/scripts/`, and the data is regenerated from it.

## ESCO v1.2.0

- **What**: the skills pillar (13,939 knowledge/skill/competence concepts and their groups, with the
  broader/narrower hierarchy), the occupations pillar (3,039 occupations with ISCO grouping and ESCO
  codes), and each occupation's essential and optional skills (67,621 essential + 61,382 optional
  relations). English labels only.
- **Files**: `packages/graph/src/ontology/generated/esco/{skills,occupations,occupation-skills}.json`
- **Generator**: `packages/graph/scripts/import-esco.mts` (run `npx tsx packages/graph/scripts/import-esco.mts <dir with the CSVs>`; the CSVs are not committed)
- **Source**: "ESCO dataset - v1.2.0 - classification - en - csv" from
  [esco.ec.europa.eu/en/use-esco/download](https://esco.ec.europa.eu/en/use-esco/download)
- **Licence**: free reuse for any purpose under [Commission Decision 2011/833/EU](https://eur-lex.europa.eu/eli/dec/2011/833/oj)
  (reuse of Commission documents), which requires attribution:
  > This product uses ESCO - European Skills, Competences, Qualifications and Occupations.
  > © European Union, 1995-2026. https://esco.ec.europa.eu/
- **Provenance**: the pack was verified against the official ESCO web-service API on 2026-12-03: of 40
  concepts sampled at random, 37 matched preferred labels exactly, 2 had been renamed in the current
  minor release (v1.2.1), and 1 had been obsoleted — the expected difference between v1.2.0 and v1.2.1.
- **What it is used for**: the skill hierarchy behind skill relations (a specific kind of / a sibling of /
  the broader field of), and occupation → skills evidence for matching.
