/**
 * Generates packages/graph/src/ontology/generated/esco/*.json from the ESCO v1.2.0 classification CSV pack (English).
 *
 * Run once per ESCO version from a machine with the CSV pack on disk:
 *   npx tsx packages/graph/scripts/import-esco.mts <dir-with-csvs>
 *
 * The pack is the official "ESCO dataset - v1.2.0 - classification - en - csv" from
 * https://esco.ec.europa.eu/en/use-esco/download (19 CSV files; this script reads five of them).
 * Licence: European Commission Decision 2011/833/EU — free reuse with attribution, which the
 * generated files carry in their `provenance` block and docs/data-sources.md spells out.
 *
 * The script is deterministic: no randomness, every list sorted, so re-running on the same input
 * produces byte-identical output. Records are written one per line so git diffs stay readable.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Row = Record<string, string>;

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "../src/ontology/generated/esco");
const csvDir = process.argv[2];
if (!csvDir) {
  console.error("usage: npx tsx packages/graph/scripts/import-esco.mts <dir with ESCO v1.2.0 en CSVs>");
  process.exit(1);
}

const PROVENANCE = {
  source: "ESCO v1.2.0 - classification - en - csv (European Commission)",
  sourceUrl: "https://esco.ec.europa.eu/en/use-esco/download",
  licence: "Free reuse under European Commission Decision 2011/833/EU (attribution required)",
  attribution:
    "This product uses ESCO - European Skills, Competences, Qualifications and Occupations. © European Union, 1995-2026. https://esco.ec.europa.eu/",
  generator: "packages/graph/scripts/import-esco.mts",
  ids: "ESCO URI tails: kind (skill|occupation|group) plus the UUID's hex cut to 12 characters",
};

/** Reads `<name>_en.csv`: the pack's files carry the language suffix. */
const csv = (name: string): Row[] => {
  const text = readFileSync(join(csvDir, `${name}_en.csv`), "utf8");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows[0]!;
  return rows.slice(1).filter((r) => r.length === header.length && r.some((v) => v !== "")).map((r) => {
    const o: Row = {};
    header.forEach((h, i) => (o[h] = r[i]!));
    return o;
  });
};

/** ESCO URI "http://data.europa.eu/esco/skill/<uuid>" -> "skill/<first 12 hex of the uuid>", or null for other kinds (isced-f fields). */
const idOf = (uri: string): string | null => {
  const m = uri.match(/esco\/(skill|occupation|concept)\/([0-9a-f-]+)/);
  if (!m) return null;
  const kind = m[1] === "concept" ? "group" : m[1];
  return `${kind}/${m[2]!.replace(/-/g, "").slice(0, 12)}`;
};

const labels = (raw: string): string[] =>
  [...new Set(raw.split("\n").map((s) => s.trim()).filter(Boolean))].sort((a, b) => (a < b ? -1 : 1));

/** One JSON record per line, so the file stays grep-able and git diffs show changed records. */
const writeFile = (name: string, provenance: object, key: string, records: object[]) => {
  const lines = records.map((r) => "  " + JSON.stringify(r)).join(",\n");
  const doc = `{\n "provenance": ${JSON.stringify(provenance, null, 1).replace(/\n/g, "\n ")},\n "${key}": [\n${lines}\n ]\n}\n`;
  writeFileSync(join(outDir, name), doc);
  console.log(name, records.length, "records");
};

mkdirSync(outDir, { recursive: true });

// ---- skills: every knowledge/skill/competence concept, plus the skill groups they hang from --------------

const skillsCsv = csv("skills");
const groupsCsv = csv("skillGroups");
const broaderCsv = csv("broaderRelationsSkillPillar");

type Skill = { id: string; label: string; alt: string[]; type: string; reuse: string; parents: string[] };
const byId = new Map<string, Skill>();
for (const r of skillsCsv) {
  if (r.status !== "released") continue;
  byId.set(idOf(r.conceptUri), {
    id: idOf(r.conceptUri),
    label: r.preferredLabel,
    alt: labels(r.altLabels),
    type: r.skillType || "skill/competence",
    reuse: r.reuseLevel || "unknown",
    parents: [],
  });
}
// Groups are parents of skills and of each other; they carry their own labels so lookups on a
// broader term ("digital skills") resolve too.
for (const r of groupsCsv) {
  if (r.status !== "released") continue;
  const id = idOf(r.conceptUri);
  if (!byId.has(id)) {
    byId.set(id, { id, label: r.preferredLabel, alt: labels(r.altLabels), type: "group", reuse: "unknown", parents: [] });
  }
}
for (const r of broaderCsv) {
  const childId = idOf(r.conceptUri);
  const parentId = idOf(r.broaderUri);
  const child = childId ? byId.get(childId) : undefined;
  const parent = parentId ? byId.get(parentId) : undefined;
  if (!child || !parent || child === parent) continue;
  if (!child.parents.includes(parent.id)) child.parents.push(parent.id);
}
const skills = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
for (const s of skills) s.parents.sort();
writeFile("skills.json", { ...PROVENANCE, counts: { skills: skills.length } }, "skills", skills);

// ---- occupations ------------------------------------------------------------------------------------------

const occupationsCsv = csv("occupations");
const iscoCsv = csv("ISCOGroups");
const iscoByCode = new Map(iscoCsv.map((r) => [r.code, r.preferredLabel] as const));
const occupations = occupationsCsv
  .filter((r) => r.status === "released")
  .map((r) => ({ id: idOf(r.conceptUri), code: r.code, label: r.preferredLabel, alt: labels(r.altLabels), isco: r.iscoGroup, iscoLabel: iscoByCode.get(r.iscoGroup) ?? "" }))
  .sort((a, b) => (a.id < b.id ? -1 : 1));
writeFile("occupations.json", { ...PROVENANCE, counts: { occupations: occupations.length } }, "occupations", occupations);

// ---- essential / optional occupation -> skill relations ---------------------------------------------------

const relationsCsv = csv("occupationSkillRelations");
const relByOcc = new Map<string, { essential: string[]; optional: string[] }>();
for (const r of relationsCsv) {
  const occ = idOf(r.occupationUri);
  const skill = idOf(r.skillUri);
  if (!occ || !skill || !byId.has(skill)) continue; // defensive: a relation the pillar CSV does not carry
  const rel = relByOcc.get(occ) ?? { essential: [], optional: [] };
  // The CSV can carry the same pair twice with different relation types; essential wins.
  if (!rel.essential.includes(skill) && !rel.optional.includes(skill)) {
    (r.relationType === "optional" ? rel.optional : rel.essential).push(skill);
  } else if (r.relationType !== "optional" && rel.optional.includes(skill)) {
    rel.optional = rel.optional.filter((s) => s !== skill);
    rel.essential.push(skill);
  }
  relByOcc.set(occ, rel);
}
const relations = [...relByOcc.entries()]
  .map(([o, r]) => ({ o, essential: r.essential.sort(), optional: r.optional.sort() }))
  .sort((a, b) => (a.o < b.o ? -1 : 1));
writeFile("occupation-skills.json", {
  ...PROVENANCE,
  counts: {
    occupations: relations.length,
    essential: relations.reduce((n, r) => n + r.essential.length, 0),
    optional: relations.reduce((n, r) => n + r.optional.length, 0),
  },
}, "relations", relations);
