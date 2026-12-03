/**
 * ESCO v1.2.0 (European Commission), imported as generated data under packages/graph/src/ontology/generated/esco/ by
 * packages/graph/scripts/import-esco.mts. Free reuse under European Commission Decision 2011/833/EU;
 * the attribution every generated file carries is spelled out in docs/data-sources.md.
 *
 * What is here: the skills pillar (knowledge, skills and competences plus the groups they hang from,
 * with the broader/narrower hierarchy), the occupations pillar (with ISCO grouping and ESCO codes),
 * and each occupation's essential and optional skills. Nothing is hand-edited: regenerate, don't edit.
 *
 * Loading is lazy and cached: the JSON is only read when a caller imports this module's loader, so
 * packages that do not use the ontology pay nothing.
 */
import { readFileSync } from "node:fs";

export type EscoProvenance = {
  source: string;
  sourceUrl: string;
  licence: string;
  attribution: string;
  generator: string;
  ids: string;
  counts: Record<string, number>;
};

export type EscoSkill = { id: string; label: string; alt: string[]; type: string; reuse: string; parents: string[] };
export type EscoOccupation = { id: string; code: string; label: string; alt: string[]; isco: string; iscoLabel: string };
export type EscoOccupationSkills = { o: string; essential: string[]; optional: string[] };

export type EscoData = {
  provenance: EscoProvenance;
  skills: Map<string, EscoSkill>;
  occupations: Map<string, EscoOccupation>;
  /** occupation id -> its essential and optional skill ids */
  occupationSkills: Map<string, { essential: string[]; optional: string[] }>;
  /** normalized label -> skill ids whose preferred or alternative label it is */
  skillIdsByLabel: Map<string, string[]>;
  /** normalized label -> occupation ids whose preferred or alternative label it is */
  occupationIdsByLabel: Map<string, string[]>;
  /** ESCO occupation code (e.g. "2512.2") -> occupation id */
  occupationByCode: Map<string, string>;
  /** transitive broader chain of a skill, nearest first; the skill's own id is not included */
  ancestorsOf: (skillId: string) => string[];
};

export const dataUrl = (name: string): URL => new URL(`./generated/esco/${name}.json`, import.meta.url);

/**
 * Lookup key for a label: lower case, whitespace collapsed, trailing punctuation dropped. A
 * disambiguating parenthetical ("Python (computer programming)") also keys its stem ("python").
 */
export function labelKey(raw: string): string {
  const base = raw.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "");
  return base;
}

function addLabel(map: Map<string, string[]>, key: string, id: string) {
  if (!key) return;
  const ids = map.get(key);
  if (ids) { if (!ids.includes(id)) ids.push(id); } else map.set(key, [id]);
}

function labelKeys(label: string): string[] {
  const base = labelKey(label);
  const stem = base.match(/^(.*?)\s*\([^)]*\)$/)?.[1]?.trim() ?? "";
  return stem && stem !== base ? [base, stem] : [base];
}

function read<T>(name: string): { provenance: EscoProvenance } & T {
  return JSON.parse(readFileSync(dataUrl(name), "utf8")) as { provenance: EscoProvenance } & T;
}

let cached: EscoData | null = null;

export function loadEsco(): EscoData {
  if (cached) return cached;
  const { provenance, skills } = read<{ skills: EscoSkill[] }>("skills");
  const occ = read<{ occupations: EscoOccupation[] }>("occupations");
  const rel = read<{ relations: EscoOccupationSkills[] }>("occupation-skills");

  const skillMap = new Map(skills.map((s) => [s.id, s]));
  const skillIdsByLabel = new Map<string, string[]>();
  for (const s of skills) for (const key of labelKeys(s.label)) addLabel(skillIdsByLabel, key, s.id);
  for (const s of skills) for (const label of s.alt) addLabel(skillIdsByLabel, labelKey(label), s.id);
  for (const ids of skillIdsByLabel.values()) ids.sort();

  const occupations = new Map(occ.occupations.map((o) => [o.id, o]));
  const occupationIdsByLabel = new Map<string, string[]>();
  for (const o of occ.occupations) {
    for (const key of labelKeys(o.label)) addLabel(occupationIdsByLabel, key, o.id);
    for (const label of o.alt) addLabel(occupationIdsByLabel, labelKey(label), o.id);
  }
  for (const ids of occupationIdsByLabel.values()) ids.sort();

  const occupationSkills = new Map(rel.relations.map((r) => [r.o, { essential: r.essential, optional: r.optional }]));
  const occupationByCode = new Map(occ.occupations.map((o) => [o.code, o.id]));

  cached = {
    provenance,
    skills: skillMap,
    occupations,
    occupationSkills,
    skillIdsByLabel,
    occupationIdsByLabel,
    occupationByCode,
    ancestorsOf: (skillId: string): string[] => {
      const out: string[] = [];
      const visit = (id: string) => {
        for (const p of skillMap.get(id)?.parents ?? []) {
          if (!out.includes(p)) { out.push(p); visit(p); }
        }
      };
      visit(skillId);
      return out;
    },
  };
  return cached;
}
