/**
 * Generates packages/graph/src/ontology/generated/onet/*.json from the O*NET 31.0 text database and
 * the official ESCO <-> O*NET-SOC crosswalk.
 *
 * Run once per O*NET version from a machine with the downloads on disk:
 *   npx tsx packages/graph/scripts/import-onet.mts <dir-with-unzipped-db_31_0_text> <dir-with-crosswalk-xlsx>
 *
 * Sources (the two directories may be the same):
 *   - "O*NET 31.0 Database" text files, https://www.onetcenter.org/database.html — the Occupation Data,
 *     Job Zones, Job Zone Reference, Software Skills (technology skills) and Job Titles files.
 *   - "ESCO to O*NET-SOC" crosswalk, https://www.onetcenter.org/crosswalks.html, published jointly by
 *     the European Commission and USDOL/ETA. The crosswalk ships as .xlsx only; the script reads it
 *     with a small built-in zip reader so no new dependency is needed.
 *
 * Licences: O*NET data is CC BY 4.0 (attribution and version notice required), the crosswalk is free
 * from the same page. The generated files carry both in their `provenance` block; docs/data-sources.md
 * spells them out. Deterministic: no randomness, every list sorted; reruns are byte-identical.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "../src/ontology/generated/onet");
const [dbDir, xlsxDir = dbDir] = process.argv.slice(2);
if (!dbDir) {
  console.error("usage: npx tsx packages/graph/scripts/import-onet.mts <dir with db_31_0_text files> [dir with ESCO_to_ONET-SOC.xlsx]");
  process.exit(1);
}

const PROVENANCE = {
  source: "O*NET 31.0 Database (text files) plus the ESCO to O*NET-SOC crosswalk",
  sourceUrl: "https://www.onetcenter.org/database.html and https://www.onetcenter.org/crosswalks.html",
  licence:
    "O*NET 31.0 Database: CC BY 4.0 (attribution and version notice required). ESCO to O*NET-SOC crosswalk: published jointly by the European Commission and USDOL/ETA, free download.",
  attribution:
    "This product uses information from O*NET 31.0 Database by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under the CC BY 4.0 license. O*NET® is a trademark of USDOL/ETA. The ESCO to O*NET-SOC crosswalk is published jointly by the European Commission and USDOL/ETA.",
  generator: "packages/graph/scripts/import-onet.mts",
};

const tsv = (name: string): Record<string, string>[] => {
  const lines = readFileSync(join(dbDir, `${name}.txt`), "utf8").split("\n").filter((l) => l !== "");
  const header = lines[0]!.split("\t");
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    const o: Record<string, string> = {};
    header.forEach((h, i) => (o[h] = cells[i] ?? ""));
    return o;
  });
};

// ---- minimal zip reader for the crosswalk .xlsx ----------------------------------------------------------------------

type ZipEntry = { name: string; data: Buffer };

function readZip(buf: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  // End of central directory: scan from the back for the signature.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("bad central directory");
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const localAt = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const localNameLen = buf.readUInt16LE(localAt + 26);
    const localExtraLen = buf.readUInt16LE(localAt + 28);
    const dataAt = localAt + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataAt, dataAt + size);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    entries.push({ name, data });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Cell values of the first sheet, as string rows keyed by column letter. */
function xlsxFirstSheet(buf: Buffer): Map<string, string>[] {
  const entries = readZip(buf);
  const sharedRaw = entries.find((e) => e.name === "xl/sharedStrings.xml")?.data.toString("utf8") ?? "";
  const shared: string[] = [];
  for (const si of sharedRaw.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push([...si[1]!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]!).join(""));
  }
  const sheetName = entries.map((e) => e.name).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))!;
  const sheet = entries.find((e) => e.name === sheetName)!.data.toString("utf8");
  const rows: Map<string, string>[] = [];
  for (const row of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = new Map<string, string>();
    for (const c of row[1]!.matchAll(/<c r="([A-Z]+)\d+"(?:[^>]*t="(\w+)")?[^>]*>(?:<v>([^<]*)<\/v>)?/g)) {
      const [, col, type, v] = c;
      if (v === undefined) continue;
      cells.set(col!, type === "s" ? shared[Number(v)] ?? "" : v!);
    }
    if (cells.size) rows.push(cells);
  }
  return rows;
}

const writeFile = (name: string, provenance: object, key: string, records: object[]) => {
  const lines = records.map((r) => "  " + JSON.stringify(r)).join(",\n");
  const doc = `{\n "provenance": ${JSON.stringify(provenance, null, 1).replace(/\n/g, "\n ")},\n "${key}": [\n${lines}\n ]\n}\n`;
  writeFileSync(join(outDir, name), doc);
  console.log(name, records.length, "records");
};

mkdirSync(outDir, { recursive: true });

// ---- occupations with their Job Zone ----------------------------------------------------------------------------------

const occupationData = tsv("Occupation Data");
const jobZones = tsv("Job Zones");
const zoneBySoc = new Map(jobZones.map((r) => [r["O*NET-SOC Code"], Number(r["Job Zone"])] as const));
const occupations = occupationData
  .map((r) => ({ soc: r["O*NET-SOC Code"], title: r.Title, zone: zoneBySoc.get(r["O*NET-SOC Code"]) ?? null }))
  .sort((a, b) => (a.soc < b.soc ? -1 : 1));
writeFile("occupations.json", { ...PROVENANCE, counts: { occupations: occupations.length, withJobZone: occupations.filter((o) => o.zone !== null).length } }, "occupations", occupations);

// ---- technology skills (the Software Skills file: what each occupation uses, and whether it is hot/in demand) ----------

const tech = tsv("Software Skills");
const technologySkills = tech
  .map((r) => ({
    soc: r["O*NET-SOC Code"],
    n: r["Workplace Example"],
    c: r["Element Name"],
    hot: r["Hot Technology"] === "Y" || undefined,
    inDemand: r["In Demand"] === "Y" || undefined,
  }))
  .sort((a, b) => (a.soc < b.soc ? -1 : 1) || (a.n < b.n ? -1 : 1));
writeFile("technology-skills.json", { ...PROVENANCE, counts: { rows: technologySkills.length, hot: technologySkills.filter((r) => r.hot).length } }, "technologySkills", technologySkills);

// ---- job titles (alternate titles per occupation, for matching posting titles) -----------------------------------------

const titleRows = tsv("Job Titles");
const seen = new Set<string>();
const titles: { soc: string; t: string }[] = [];
for (const r of titleRows) {
  const t = r["Job Title"].trim();
  const soc = r["O*NET-SOC Code"];
  if (!t || t.toLowerCase() === "n/a") continue;
  const k = `${soc}\t${t.toLowerCase()}`;
  if (seen.has(k)) continue;
  seen.add(k);
  titles.push({ soc, t });
}
titles.sort((a, b) => (a.soc < b.soc ? -1 : 1) || (a.t < b.t ? -1 : 1));
writeFile("titles.json", { ...PROVENANCE, counts: { titles: titles.length } }, "titles", titles);

// ---- the official ESCO <-> O*NET-SOC crosswalk -------------------------------------------------------------------------

const xlsxPath = readdirSync(xlsxDir).find((f) => /esco.*onet.*\.xlsx$/i.test(f));
if (!xlsxPath) throw new Error(`no ESCO_to_ONET-SOC.xlsx in ${xlsxDir}`);
const rows = xlsxFirstSheet(readFileSync(join(xlsxDir, xlsxPath)));
const dataRows = rows.filter((r) => /^[0-9]/.test(r.get("A") ?? "") && /^\d\d-\d{4}/.test(r.get("C") ?? ""));
const crosswalk = dataRows
  .map((r) => ({ escoCode: r.get("A")!, escoTitle: r.get("B")!, soc: r.get("C")!, socTitle: r.get("D")! }))
  .sort((a, b) => (a.escoCode < b.escoCode ? -1 : 1) || (a.soc < b.soc ? -1 : 1));
writeFile("esco-crosswalk.json", { ...PROVENANCE, crosswalkFile: xlsxPath, counts: { rows: crosswalk.length, escoCodes: new Set(crosswalk.map((r) => r.escoCode)).size, socCodes: new Set(crosswalk.map((r) => r.soc)).size } }, "crosswalk", crosswalk);
