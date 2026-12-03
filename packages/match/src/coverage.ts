/**
 * Coverage of requirements against the skill vocabulary: how many requirements map to any canonical
 * skill node at all. Used by packages/match/scripts/coverage-report.mts to measure what the imported
 * ontologies add over the hand table alone, on real specs; kept as pure functions so tests can pin
 * them without a database.
 */
import { findSkillsInText, type SkillMap } from "./skills.js";

export type RequirementSample = { text: string; family?: string };

export type FamilyCoverage = { total: number; mapped: number };
export type CoverageStats = {
  total: number;
  /** requirements that resolve to at least one canonical node under this map */
  mapped: number;
  byFamily: Record<string, FamilyCoverage>;
};

/** One pass with one skill map: how many of the requirements resolve to a node. */
export function coverageStats(requirements: readonly RequirementSample[], map: SkillMap): CoverageStats {
  const byFamily = new Map<string, FamilyCoverage>();
  let mapped = 0;
  for (const r of requirements) {
    const keys = findSkillsInText(r.text, map);
    if (keys.length > 0) mapped++;
    const fam = r.family && r.family !== "" ? r.family : "other";
    const f = byFamily.get(fam) ?? { total: 0, mapped: 0 };
    f.total++;
    if (keys.length > 0) f.mapped++;
    byFamily.set(fam, f);
  }
  const byFamilyOut: Record<string, FamilyCoverage> = {};
  for (const [k, v] of [...byFamily.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) byFamilyOut[k] = v;
  return { total: requirements.length, mapped, byFamily: byFamilyOut };
}

/** Requirements the second map resolves that the first does not, with the keys that are new. */
export function coverageGain(requirements: readonly RequirementSample[], before: SkillMap, after: SkillMap): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of requirements) {
    const beforeKeys = findSkillsInText(r.text, before);
    const fresh = findSkillsInText(r.text, after).filter((k) => !beforeKeys.includes(k));
    if (fresh.length > 0) out.set(r.text, fresh);
  }
  return out;
}

/** One line of the report: "23/40 (58%)". */
export const coverageLine = (c: { total: number; mapped: number }): string =>
  `${c.mapped}/${c.total} (${c.total === 0 ? "n/a" : Math.round((c.mapped / c.total) * 100)}%)`;
