/**
 * The resume-parsing benchmark runner. Runs one or more parsers over the labelled fixtures in
 * packages/graph/src/benchmark/ and scores them, writing a JSON result and printing a Markdown table.
 *
 *   npx tsx scripts/eval/parse-benchmark.mts                       # the deterministic fallback parser
 *   npx tsx scripts/eval/parse-benchmark.mts --parser model        # the small-model path (OPENAI_API_KEY, real spend)
 *   npx tsx scripts/eval/parse-benchmark.mts --parser heuristic,model
 *   npx tsx scripts/eval/parse-benchmark.mts --json out.json       # default scripts/eval/results/parse-benchmark-<parser>.json
 *
 * Baselines live in scripts/eval/results/ as parse-benchmark-<parser>.json|.md so a later change can be diffed against
 * them. Every resume in the fixture set is synthetic (invented people and employers, example.com addresses, 555 phone
 * numbers); nothing here reads a real person's data.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { costMicros, complete } from "@norinote/ai";
import { ResumeGraphSchema, draftsFromModel, heuristicPoints, parseContact, RESUME_SYSTEM } from "@norinote/graph";
import {
  aggregate, aggregateByTag, allFixtureIds, extractFixture, HEURISTIC_PARSER, loadFixture, score,
  type FixtureScore, type ParseOutput,
} from "../../packages/graph/src/benchmark/harness.ts";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const resultsDir = path.join(root, "scripts", "eval", "results");

const names = (opt("parser", "heuristic") ?? "").split(",").filter(Boolean);
const OUT = opt("json");

// ---- run -------------------------------------------------------------------------------------------------------------

type RunRecord = { id: string; error?: string; score: FixtureScore };
type Usage = { prompt: number; completion: number; costMicros: number };

/** One parser run over every fixture. "model" is the production path (small tier, the graph's own prompt and schema). */
async function runParser(name: string, ids: string[]): Promise<{ records: RunRecord[]; usage: Usage }> {
  const records: RunRecord[] = [];
  const usage: Usage = { prompt: 0, completion: 0, costMicros: 0 };
  // External extraction baselines use the same deterministic structuring, so the comparison isolates the extraction layer.
  const externalText = await externalExtract(name);
  for (const id of ids) {
    const { gt, file } = loadFixture(id);
    const extracted = await extractFixture(file);
    let out: ParseOutput;
    if (name === "model" && !extracted.error) {
      try {
        const res = await complete({
          tier: "small",
          system: RESUME_SYSTEM,
          input: `Resume:\n\n${extracted.text.slice(0, 30_000)}`,
          schema: ResumeGraphSchema,
          schemaName: "career_graph",
          strict: true,
        });
        usage.prompt += res.usage.promptTokens;
        usage.completion += res.usage.completionTokens;
        usage.costMicros += costMicros(res.model, res.usage);
        out = { points: draftsFromModel(res.output, extracted.text), contact: parseContact(extracted.text, extracted.links) };
      } catch (e) {
        out = { points: [], contact: parseContact(extracted.text), error: e instanceof Error ? e.message : String(e) };
      }
    } else if (name === "heuristic") {
      out = HEURISTIC_PARSER.run(file, extracted);
    } else if (name === "model") {
      out = { points: [], contact: null, error: extracted.error };
    } else if (externalText) {
      let text: string | null;
      try {
        text = await externalText(file, extracted);
      } catch (e) {
        text = null;
        console.error(`${name}: ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      out = text === null
        ? { points: [], contact: null, error: `${name} could not read this fixture` }
        : text.trim().length < 20 && gt.format !== "pdf"
          ? { points: [], contact: null, error: `${name} produced no text` }
          : { points: heuristicPoints(text), contact: parseContact(text) };
    } else {
      throw new Error(`unknown parser ${name}`);
    }
    records.push({ id, error: out.error, score: score(out, gt) });
  }
  return { records, usage };
}

/**
 * External extraction baselines (licence checked by hand: pdf-parse Apache-2.0, docling MIT). Both feed their text into
 * the same deterministic structuring, so only the extraction layer differs. Neither is a repo dependency: the runner
 * loads them if installed, and says so when they are not.
 */
type ExternalExtract = (file: { name: string; mime: string; bytes: Uint8Array }, extracted: { text: string }) => Promise<string | null>;

async function externalExtract(name: string): Promise<ExternalExtract | null> {
  if (name === "pdf-parse") {
    const { PDFParse } = await import("pdf-parse");
    return async (file, extracted) => {
      if (file.mime !== "application/pdf") return extracted.text; // txt/md pass through; docx unsupported
      const dir = await import("node:os");
      const fs = await import("node:fs");
      const tmp = `${dir.tmpdir()}/bench-${Math.random().toString(36).slice(2)}.pdf`;
      fs.writeFileSync(tmp, file.bytes);
      try {
        const parser = new PDFParse({ url: tmp });
        const res = await parser.getText();
        return res.text ?? "";
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    };
  }
  if (name === "docling") {
    const { execFile } = await import("node:child_process");
    // The CLI may be on PATH or reached through uvx (an ephemeral install, no repo dependency).
    const probe = await new Promise<string | null>((resolve) => {
      execFile("docling", ["--version"], { timeout: 60_000 }, (err) => resolve(err ? "uvx" : "direct"));
    });
    if (!probe) throw new Error("docling not installed (MIT, runs via `uvx --from docling docling …`)");
    const argv = probe === "uvx" ? ["uvx", "--from", "docling", "docling", "convert"] : ["docling", "convert"];
    const run = (args: string[]) => new Promise<string>((resolve, reject) => {
      execFile(argv[0]!, [...argv.slice(1), ...args], { timeout: 180_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err).slice(0, 400)));
        else resolve(stdout);
      });
    });
    return async (file, extracted) => {
      if (file.mime !== "application/pdf") return extracted.text;
      const dir = await import("node:os");
      const fs = await import("node:fs");
      const tmp = `${dir.tmpdir()}/bench-${Math.random().toString(36).slice(2)}`;
      fs.mkdirSync(tmp, { recursive: true });
      try {
        const src = `${tmp}/resume.pdf`;
        fs.writeFileSync(src, file.bytes);
        await run([src, "--to", "text", "--output", tmp]);
        const out = fs.readdirSync(tmp).find((f) => f.startsWith("resume.") && f.endsWith(".txt"));
        return out ? fs.readFileSync(`${tmp}/${out}`, "utf8") : "";
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    };
  }
  return null;
}

// ---- report ----------------------------------------------------------------------------------------------------------

const fmt = (v: number | null, d = 3): string => (v === null ? "-" : v.toFixed(d));

function table(rows: [string, string][]): string {
  const width = Math.max(...rows.map(([k]) => k.length));
  const lines = [`| ${"metric".padEnd(width)} | value |`, `|-${"-".repeat(width)}-|------|`];
  for (const [k, v] of rows) lines.push(`| ${k.padEnd(width)} | ${v} |`);
  return lines.join("\n");
}

function report(records: RunRecord[], parser: string, usage: Usage): string {
  const scores = records.map((r) => r.score);
  const a = aggregate(scores);
  const byTag = aggregateByTag(scores);
  const errors = records.filter((r) => r.error);
  const out: string[] = [];
  out.push(`# Resume parsing benchmark — ${parser}`);
  out.push("");
  out.push(`${a.fixtures} fixtures (${records.filter((r) => !r.error).length} parsed${errors.length ? `, ${errors.length} refused by extraction` : ""}).`);
  out.push("");
  const entityRows: [string, string][] = [];
  for (const [label, e] of [
    ["roles", a.roles] as const,
    ["education", a.education] as const,
    ["certifications", a.certifications] as const,
  ]) {
    entityRows.push([`${label} gold / predicted / matched`, `${e.gold} / ${e.predicted} / ${e.matched}`]);
    for (const [name, f] of Object.entries(e.fields)) {
      entityRows.push([`${label} ${name} p/r/f1`, `${fmt(f.p)} / ${fmt(f.r)} / ${fmt(f.f1)}`]);
    }
  }
  out.push(table([
    ...entityRows,
    ["skills p / r / f1", `${fmt(a.skills.p)} / ${fmt(a.skills.r)} / ${fmt(a.skills.f1)}`],
    ["dates exact p / r / f1", `${fmt(a.dates.p)} / ${fmt(a.dates.r)} / ${fmt(a.dates.f1)}`],
    ["dates right-year-wrong-month", String(a.dates.partial)],
    ["contact accuracy", fmt(a.contact.accuracy)],
    ["entity field micro-F1", fmt(a.fieldF1)],
    ["entity points predicted vs gold", `${a.points.predicted} vs ${a.points.gold}`],
    ...(usage.prompt
      ? ([["model tokens in / out", `${usage.prompt} / ${usage.completion}`], ["model spend USD", (usage.costMicros / 1e6).toFixed(4)]] as [string, string][])
      : []),
  ]));
  out.push("");
  out.push("## Per failure class");
  out.push("");
  for (const [tag, t] of Object.entries(byTag)) {
    out.push(`- **${tag}** (${t.fixtures} fixtures): fieldF1 ${fmt(t.fieldF1)}, skills f1 ${fmt(t.skills.f1)}, dates f1 ${fmt(t.dates.f1)}, contact ${fmt(t.contact.accuracy)}, roles matched ${t.roles.matched}/${t.roles.gold}`);
  }
  out.push("");
  out.push("## Per fixture");
  out.push("");
  out.push("| fixture | tags | roles | edu | certs | skills p/r | start p/r | end p/r | contact | err |");
  out.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const r of records) {
    const s = r.score;
    const pr = (e: { fields: Record<string, { tp: number; fp: number; fn: number }> }, k: string) => {
      const f = e.fields[k];
      if (!f) return "-";
      const p = f.tp + f.fp ? f.tp / (f.tp + f.fp) : null;
      const r = f.tp + f.fn ? f.tp / (f.tp + f.fn) : null;
      return `${fmt(p, 2)}/${fmt(r, 2)}`;
    };
    const skillP = s.skills.predicted ? s.skills.tp / s.skills.predicted : null;
    const skillR = s.skills.gold ? s.skills.tp / s.skills.gold : null;
    out.push(`| ${s.id} | ${s.tags.join(",") || "-"} | ${s.roles.matched}/${s.roles.gold} | ${s.education.matched}/${s.education.gold} | ${s.certifications.matched}/${s.certifications.gold} | ${fmt(skillP, 2)}/${fmt(skillR, 2)} | ${pr(s.roles, "start")} | ${pr(s.roles, "end")} | ${s.contact.correct}/${s.contact.total} | ${r.error ? "yes" : "-"} |`);
  }
  out.push("");
  const missed: Record<string, number> = {}, extra: Record<string, number> = {};
  for (const r of records) {
    for (const f of r.score.contact.missed) missed[f] = (missed[f] ?? 0) + 1;
    for (const f of r.score.contact.extra) extra[f] = (extra[f] ?? 0) + 1;
  }
  out.push(`Contact fields missed (field: fixtures): ${JSON.stringify(missed)}`);
  out.push("");
  out.push(`Contact false positives (field: fixtures): ${JSON.stringify(extra)}`);
  out.push("");
  return out.join("\n");
}

// ---- main ------------------------------------------------------------------------------------------------------------

mkdirSync(resultsDir, { recursive: true });
for (const name of names) {
  const { records, usage } = await runParser(name, allFixtureIds());
  const md = report(records, name, usage);
  console.log(md);
  const jsonPath = OUT ?? path.join(resultsDir, `parse-benchmark-${name}.json`);
  writeFileSync(jsonPath, JSON.stringify({ parser: name, generatedAt: new Date().toISOString(), usage, records }, null, 2));
  writeFileSync(jsonPath.replace(/\.json$/, ".md"), md);
  console.log(`\nwrote ${jsonPath}`);
}
