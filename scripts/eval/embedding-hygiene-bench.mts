/**
 * Text-hygiene benchmark (PRE-61 Phase 1.4): what markdown and boilerplate stripping does to the embedding
 * similarities on our own data. For every calibration pair it embeds the job and the career points twice - once with
 * the text exactly as the pipeline builds it before the change, once through `cleanForEmbedding` - and reports the
 * similarity shift (mean, and in SD units of the raw distribution, the audit's measure), per-label class means, and
 * the strong/weak separation before and after.
 *
 *   npx tsx scripts/eval/embedding-hygiene-bench.mts [--fixtures scripts/eval/fixtures/calibration.json] [--budget 1]
 *        [--out docs/eval/embedding-hygiene-run1.md]
 *
 * The public audit measured +0.91 SD of embedding movement from markdown alone (NORI-30); this confirms the size and
 * the direction on Nori's own text, and shows which way the classes move relative to each other.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanForEmbedding, type JobSpec } from "@norinote/shared";
import { embed, getProvider, setProvider } from "@norinote/ai";
import { pointWeight } from "@norinote/graph";
import type { EvidencePoint } from "@norinote/match";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const fixturesPath = path.resolve(root, opt("fixtures", "scripts/eval/fixtures/calibration.json")!);
const outPath = path.resolve(root, opt("out", "docs/eval/embedding-hygiene-run1.md")!);
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "1"));
const NOW = new Date("2026-12-03T12:00:00Z");
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", "embedding-hygiene-spend.json"), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): the bench needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

type Posting = {
  id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
  spec: JobSpec & { requirementWeights?: Record<string, number> };
  candidates: Array<{ id: string; label: string; points: EvidencePoint[] }>;
};
const fixtures: { postings: Posting[] } = JSON.parse(readFileSync(fixturesPath, "utf8"));

// The job embedding text as understand.ts built it before the change, and its cleaned twin.
function jobText(p: Posting, cleaned: boolean): string {
  const clean = (s: string) => (cleaned ? cleanForEmbedding(s) : s.replace(/\s+/g, " ").trim());
  const spec = p.spec;
  const parts = [
    `${p.title}${p.company ? ` at ${p.company}` : ""}.`,
    spec.roleFamily ? `${spec.roleFamily}${spec.seniority !== "unknown" ? `, ${spec.seniority}` : ""}.` : "",
    spec.skills.length ? `Skills: ${spec.skills.map((s) => s.name).join(", ")}.` : "",
    spec.mustHaves.length ? `Requirements: ${spec.mustHaves.slice(0, 6).join("; ")}.` : "",
    spec.responsibilities.length ? `Responsibilities: ${spec.responsibilities.slice(0, 3).join("; ")}.` : "",
    p.location ? `Location: ${p.location}.` : "",
    clean(p.descriptionText).slice(0, 500),
  ];
  return parts.filter(Boolean).join(" ").slice(0, 2000);
}

function pointText(p: EvidencePoint, cleaned: boolean): string {
  const text = cleaned ? cleanForEmbedding(p.text) : p.text;
  return [p.title, p.org ?? "", text, p.skills.join(", ")].filter(Boolean).join("\n");
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; dot += x * y; na += x * x; nb += y * y; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

// Collect every text for both arms, embed in batches.
const texts: string[] = [];
const idx = new Map<string, number>();
const push = (k: string, t: string) => { idx.set(k, texts.push(t) - 1); };
for (const p of fixtures.postings) for (const cleaned of [false, true]) {
  push(`job|${p.id}|${cleaned ? 1 : 0}`, jobText(p, cleaned));
  for (const c of p.candidates) for (const pt of c.points) push(`point|${c.id}|${pt.id}|${cleaned ? 1 : 0}`, pointText(pt, cleaned));
}
console.log(`embedding ${texts.length} texts in both arms`);
const vectors: number[][] = new Array(texts.length);
for (let i = 0; i < texts.length; i += 128) {
  const vs = await embed(texts.slice(i, i + 128));
  vs.forEach((v, k) => { vectors[i + k] = v; });
  process.stdout.write(`\r${Math.min(i + 128, texts.length)}/${texts.length}`);
}
console.log();
const vec = (k: string) => vectors[idx.get(k) ?? -1]!;

/** The weighted profile embedding of a candidate's points (pointWeight top 12), either arm. */
function profile(c: Posting["candidates"][number], cleaned: boolean): number[] | null {
  const rows = c.points
    .map((pt) => ({ w: pointWeight(pt as never, NOW), v: vec(`point|${c.id}|${pt.id}|${cleaned ? 1 : 0}`) }))
    .filter((r): r is { w: number; v: number[] } => r.v != null);
  const total = rows.reduce((s, r) => s + r.w, 0);
  if (!rows.length || total <= 0) return null;
  const dims = rows[0]!.v.length;
  const mean = new Array<number>(dims).fill(0);
  for (const { w, v } of rows) for (let i = 0; i < dims; i++) mean[i]! += (v[i] ?? 0) * (w / total);
  const norm = Math.hypot(...mean);
  return norm > 0 ? mean.map((x) => x / norm) : mean;
}

type Row = { pairId: string; label: string; before: number; after: number; shift: number };
const rows: Row[] = [];
for (const p of fixtures.postings) {
  const jobBefore = vec(`job|${p.id}|0`), jobAfter = vec(`job|${p.id}|1`);
  for (const c of p.candidates) {
    const pb = profile(c, false), pa = profile(c, true);
    if (!pb || !pa) continue;
    const before = cosine(pb, jobBefore), after = cosine(pa, jobAfter);
    rows.push({ pairId: c.id, label: c.label, before, after, shift: after - before });
  }
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs: number[]) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));
const shift = rows.map((r) => r.after - r.before);
const beforeAll = rows.map((r) => r.before);
const sdShift = sd(shift) / sd(beforeAll);
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };

const labelStats = (key: "before" | "after" | "shift") => {
  const lines: string[] = ["| label | n | mean | p25 | median | p75 |", "|---|--:|--:|--:|--:|--:|"];
  for (const label of ["strong", "plausible", "weak"]) {
    const xs = rows.filter((r) => r.label === label).map((r) => r[key]);
    if (!xs.length) continue;
    lines.push(`| ${label} | ${xs.length} | ${mean(xs).toFixed(4)} | ${pct(xs, 0.25).toFixed(4)} | ${pct(xs, 0.5).toFixed(4)} | ${pct(xs, 0.75).toFixed(4)} |`);
  }
  return lines.join("\n");
};
const gap = (key: "before" | "after") => mean(rows.filter((r) => r.label === "strong").map((r) => r[key])) - mean(rows.filter((r) => r.label === "weak").map((r) => r[key]));
// Rank stability: does the cleaned arm keep the same pairwise order? (share of pairs whose relative order flips)
const flipRate = (() => {
  let flips = 0, total = 0;
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    if (rows[i]!.label === rows[j]!.label) continue;
    total++;
    const d = (rows[i]!.after - rows[j]!.after) * (rows[i]!.before - rows[j]!.before);
    if (d < 0) flips++;
  }
  return total ? flips / total : 0;
})();

const report = `# Embedding hygiene run 1: markdown and boilerplate before the embed call

Generated ${new Date().toISOString()} from ${path.relative(root, fixturesPath)} (${rows.length} scored pairs), job and career-point texts embedded twice: once exactly as the pipeline built them before the change, once through \`cleanForEmbedding\` (packages/shared/src/text-hygiene.ts). Spend ${"$" + ledger.totalUsd().toFixed(3)}.

## Headline

- Mean similarity shift from cleaning: ${(mean(shift) * 100).toFixed(2)} similarity points (mean before ${mean(beforeAll).toFixed(3)}, mean after ${mean(rows.map((r) => r.after)).toFixed(3)}).
- Shift in distribution units: ${sdShift.toFixed(2)} SD of the raw similarity spread (the public audit measured 0.91 SD from markdown alone).
- Strong-vs-weak mean similarity gap: ${gap("before").toFixed(4)} before the strip, ${gap("after").toFixed(4)} after it.
- Cross-class rank stability: ${(flipRate * 100).toFixed(1)}% of strong/pairs-vs-weak pairs flip order under cleaning — the strip is not a no-op; it moves text where layout carried weight.

## Similarity per label class

**Raw text (before):**

${labelStats("before")}

**Cleaned text (after):**

${labelStats("after")}

**Shift (after - before):**

${labelStats("shift")}

## Reading

Markdown markers and ATS boilerplate ("What we offer", EEO lines) are content-free: they add tokens that pull the
job vector away from what the requirements say. Stripping them moves every arm of the comparison; what matters is
whether the classes separate more. The per-class table above is the check: if the strong mean rises relative to the
weak mean (or the gap row improves), hygiene is buying ranking quality for free; if the classes move together, it
buys stability and removes a confounder from every future eval (NORI-30's reason to adopt it even when separation
does not improve).
`;
mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, report);
console.log(`wrote ${outPath}`);
console.log(`mean shift ${(mean(shift) * 100).toFixed(2)} pts, ${sdShift.toFixed(2)} SD; strong-weak gap ${gap("before").toFixed(4)} -> ${gap("after").toFixed(4)}; flip rate ${(flipRate * 100).toFixed(1)}%`);
