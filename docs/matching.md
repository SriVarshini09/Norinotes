# Matching

How `@norinote/match` decides how well a job fits a person. This page covers the two places where
imported ontologies (ESCO v1.2.0, O*NET 31.0, the official ESCO ↔ O*NET-SOC crosswalk — sources and
licences in docs/data-sources.md) now back the hand-written tables. Scoring weights did not change.

## Skills: alias table first, ontology second

The hand skill table (`packages/shared/src/skills.ts`: about 150 canonical skills with synonyms and
parent groups) remains the first and authoritative vocabulary. `match/src/ontology.ts` builds a
 bridge between it and the imported ontologies, once per process:

- Every label_lookup key is normalized the same way (lower case, non-alphanumeric runs become spaces),
  so "Node.js", "node js" and "nodejs" land on the same key, whichever vocabulary wrote them.
- A label several vocabularies share resolves to the hand key: the hand table's names and aliases are
  written into the lookup last and win. An O*NET technology named like a hand skill ("Microsoft Excel")
  resolves to that hand skill; so does an ESCO concept ("PostgreSQL").
- Skills only one vocabulary has get their own canonical keys: `esco:<id>` for ESCO concepts,
  `onet:<slug>` for O*NET Hot Technology products ("Red Hat OpenShift" → `onet:red-hat-openshift`).
  A hand skill whose name or alias is an ESCO label is joined to that ESCO concept, so relations can
  cross between the two vocabularies.

Resolution order (`canonicalSkill`, `findSkillsInText`): hand aliases first; on a miss the ontology.
In free text the ontology runs an n-gram lookup (phrases up to 4 words) over the joined labels. Two
precision rules keep ordinary prose from resolving to skills: a single word only matches when the
vocabulary marks it safe in prose (O*NET product words after their vendor prefix is stripped, and ESCO
*knowledge* terms like "SQL" or "SaaS"); ESCO skill/competence labels ("communication", "upsell")
only fire as phrases of two or more words. O*NET rows outside the Hot Technology flags are not indexed
at all — the rest of that file is dominated by niche product names whose words collide with prose.

Skill relations (`skillRelation`) keep the hand table's thresholds: 1 same, 0.75 specific kind of,
0.5 sibling under a specific group, 0.25 sibling under a broad one, 0.4 the broader field. When the
hand table has no answer, the ESCO broader/narrower hierarchy answers instead, with the same
thresholds; a shared ESCO group near the pillar roots counts as broad, deeper down as specific.

## Seniority: Job Zones where nothing else speaks

`jobLevelBand` (alignment.ts) keeps its order: a level word in the title wins, then the spec's own
seniority. Only when neither says anything does the O*NET Job Zone of the occupation replace the old
catch-all band (entry-to-principal): the title is looked up in O*NET's official and alternate titles
(seniority words such as "senior" or "manager" stripped, plural forms tried), and the occupation's
Job Zone 1–5 maps to a level band (zone 4, "considerable preparation", is the band software engineer
roles sit in). An occupation O*NET does not know keeps the old catch-all. Years-stated minimums raise
the band as before.

## Coverage report

`packages/match/scripts/coverage-report.mts` measures, over the real specs in the local database, what
share of must-haves resolve to any canonical skill node with the hand table alone and with the
ontology behind it (`PGLITE_DIR=data/pglite npx tsx packages/match/scripts/coverage-report.mts`).
The aggregation is `coverageStats`/`coverageGain` in `match/src/coverage.ts`, pinned by tests; the
report is read-only.
