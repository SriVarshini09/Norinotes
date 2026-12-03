/**
 * O*NET 31.0 (U.S. Department of Labor/ETA) and the official ESCO <-> O*NET-SOC crosswalk, imported as
 * generated data under packages/graph/src/ontology/generated/onet/ by packages/graph/scripts/import-onet.mts.
 * O*NET data is CC BY 4.0 (attribution and version notice required); the crosswalk is published jointly by
 * the European Commission and USDOL/ETA. Both attributions ship in every generated file's `provenance`
 * block and in docs/data-sources.md. Nothing is hand-edited: regenerate, don't edit.
 *
 * What is here: every O*NET occupation with its Job Zone (1-5, the external seniority anchor), the
 * technology skills each occupation uses (with hot technology and in-demand flags), the alternate job
 * titles per occupation (for mapping posting titles to O*NET occupations), and the ESCO-code to
 * O*NET-SOC crosswalk. Loading is lazy and cached.
 */
import { readFileSync } from "node:fs";
import type { EscoProvenance } from "./esco.js";

export type OnetOccupation = { soc: string; title: string; zone: number | null };
export type OnetTechnologySkill = { soc: string; n: string; c: string; hot?: true; inDemand?: true };
export type OnetTitle = { soc: string; t: string };
export type CrosswalkRow = { escoCode: string; escoTitle: string; soc: string; socTitle: string };

export type OnetData = {
  provenance: EscoProvenance;
  occupations: Map<string, OnetOccupation>;
  /** normalized title -> O*NET-SOC codes, official title and alternate titles alike */
  socIdsByTitle: Map<string, string[]>;
  /** soc code -> the occupation's technology skills */
  technologySkills: Map<string, OnetTechnologySkill[]>;
  /** ESCO/ISCO code -> O*NET-SOC codes, and back */
  crosswalkByEscoCode: Map<string, string[]>;
  crosswalkBySoc: Map<string, string[]>;
};

export const onetDataUrl = (name: string): URL => new URL(`./generated/onet/${name}.json`, import.meta.url);

/** Same normalization the ESCO loader uses for labels. */
const key = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "");

function addTo(map: Map<string, string[]>, k: string, v: string) {
  if (!k) return;
  const ids = map.get(k);
  if (ids) { if (!ids.includes(v)) ids.push(v); } else map.set(k, [v]);
}

const sortValues = (map: Map<string, string[]>) => {
  for (const ids of map.values()) ids.sort();
};

function read<T>(name: string): { provenance: EscoProvenance } & T {
  return JSON.parse(readFileSync(onetDataUrl(name), "utf8")) as { provenance: EscoProvenance } & T;
}

let cached: OnetData | null = null;

export function loadOnet(): OnetData {
  if (cached) return cached;
  const { provenance, occupations } = read<{ occupations: OnetOccupation[] }>("occupations");
  const tech = read<{ technologySkills: OnetTechnologySkill[] }>("technology-skills");
  const titles = read<{ titles: OnetTitle[] }>("titles");
  const crosswalk = read<{ crosswalk: CrosswalkRow[] }>("esco-crosswalk");

  const occupationMap = new Map(occupations.map((o) => [o.soc, o]));
  const socIdsByTitle = new Map<string, string[]>();
  for (const o of occupations) addTo(socIdsByTitle, key(o.title), o.soc);
  for (const t of titles.titles) addTo(socIdsByTitle, key(t.t), t.soc);
  sortValues(socIdsByTitle);

  const technologySkills = new Map<string, OnetTechnologySkill[]>();
  for (const row of tech.technologySkills) {
    const list = technologySkills.get(row.soc) ?? [];
    list.push(row);
    technologySkills.set(row.soc, list);
  }

  const crosswalkByEscoCode = new Map<string, string[]>();
  const crosswalkBySoc = new Map<string, string[]>();
  for (const row of crosswalk.crosswalk) {
    addTo(crosswalkByEscoCode, row.escoCode, row.soc);
    addTo(crosswalkBySoc, row.soc, row.escoCode);
  }
  sortValues(crosswalkByEscoCode);
  sortValues(crosswalkBySoc);

  cached = { provenance, occupations: occupationMap, socIdsByTitle, technologySkills, crosswalkByEscoCode, crosswalkBySoc };
  return cached;
}
