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

## O*NET 31.0 and the ESCO ↔ O*NET-SOC crosswalk

- **What**: every O*NET occupation (1,016) with its Job Zone (923 zoned), the technology skills each
    occupation uses (31,821 rows, with Hot Technology and In Demand flags), the 54,269 alternate job
    titles per occupation, and the official ESCO ↔ O*NET-SOC crosswalk (8,627 rows over 3,350 ESCO/ISCO
    codes).
- **Files**: `packages/graph/src/ontology/generated/onet/{occupations,technology-skills,titles,esco-crosswalk}.json`
- **Generator**: `packages/graph/scripts/import-onet.mts` (run `npx tsx packages/graph/scripts/import-onet.mts <dir with the unzipped db_31_0_text files> <dir with ESCO_to_ONET-SOC.xlsx>`; the downloads are not committed)
- **Source**: "O*NET 31.0 Database" text files from [onetcenter.org/database.html](https://www.onetcenter.org/database.html)
  (the Occupation Data, Job Zones, Software Skills and Job Titles files); the "ESCO to O*NET-SOC"
  crosswalk from [onetcenter.org/crosswalks.html](https://www.onetcenter.org/crosswalks.html), published
  jointly by the European Commission and USDOL/ETA.
- **Licence**: CC BY 4.0 — attribution plus the version notice, per O*NET's terms:
  > This product uses information from O*NET 31.0 Database by the U.S. Department of Labor, Employment
  > and Training Administration (USDOL/ETA). Used under the CC BY 4.0 license. O*NET® is a trademark of
  > USDOL/ETA. The ESCO to O*NET-SOC crosswalk is published jointly by the European Commission and USDOL/ETA.
- **What it is used for**: Job Zones as the external seniority anchor, technology skills per occupation as
  evidence, and the crosswalk to join ESCO occupations with O*NET occupations.
