/**
 * Tunes the dense/lexical convex combination for the vector rank (PRE-61 Phase 1.5).
 *
 * The calibration fixtures label candidate-vs-own-posting, so the honest rank protocol is the transpose: every
 * candidate acts as the user and ranks all 106 postings (its own posting is the one judged relevant; unjudged pairs
 * count as non-relevant - the same protocol TalentCLEF Task A uses). Dense features are fresh embeddings through the
 * current job-side text; lexical features are BM25 of the posting's spec document against the candidate's career
 * points, with term statistics over all spec documents standing in for the small per-user corpus the rank scores.
 * Per candidate both arms are min-max normalised over the 106 postings (TM2C2 fusion), then fused
 * `alpha * dense + (1 - alpha) * lexical`. Alpha is chosen on 80% of postings by AUC and judged on held-out postings.
 *
 *   npx tsx scripts/eval/hybrid-tune.mts [--scores scripts/eval/fixtures/calibration.json]
 *        [--budget 1] [--seed 30]
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanForEmbedding } from "@norinote/shared";
import { embed, getProvider, setProvider } from "@norinote/ai";
import { pointWeight } from "@norinote/graph";
import { requirementWords, type StoredJobSpec } from "@norinote/match";
import { corpus, queryText, scoreBm25, specDocument } from "../../packages/match/src/bm25.js";
import type { EvidencePoint } from "@norinote/match";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const fixturesPath = path.resolve(root, opt("fixtures", "scripts/eval/fixtures/calibration.json")!);
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "1"));
const SEED = Number(opt("seed", "30"));
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", "hybrid-tune-spend.json"), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): the tuner needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

type Posting = {
  id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
  spec: StoredJobSpec; sourceFamily: string;
  candidates: Array<{ id: string; label: string; laneTitles: string[]; points: EvidencePoint[] }>;
};
const fixtures: { postings: Posting[] } = JSON.parse(readFileSync(fixturesPath, "utf8"));
const postings = fixtures.postings;

// ---- embeddings (dense arm) --------------------------------------------------------------------------------------------

const texts: string[] = [];
const idx = new Map<string, number>();
const push = (k: string, t: string) => { idx.set(k, texts.push(t) - 1); };
for (const p of postings) push(`job|${p.id}`, jobText(p));
for (const p of postings) for (const c of p.candidates) for (const pt of c.points) push(`point|${c.id}|${pt.id}`, pointText(pt));
console.log(`embedding ${texts.length} texts`);
const vectors: number[][] = new Array(texts.length);
for (let i = 0; i < texts.length; i += 128) {
  const vs = await embed(texts.slice(i, i + 128));
  vs.forEach((v, k) => { vectors[i + k] = v; });
}
const vec = (k: string) => vectors[idx.get(k) ?? -1]!;

function jobText(p: Posting): string {
  const parts = [
    `${p.title}${p.company ? ` at ${p.company}` : ""}.`,
    p.spec.roleFamily ? `${p.spec.roleFamily}${p.spec.seniority !== "unknown" ? `, ${p.spec.seniority}` : ""}.` : "",
    p.spec.skills.length ? `Skills: ${p.spec.skills.map((s) => s.name).join(", ")}.` : "",
    p.spec.mustHaves.length ? `Requirements: ${p.spec.mustHaves.slice(0, 6).join("; ")}.` : "",
    p.spec.responsibilities.length ? `Responsibilities: ${p.spec.responsibilities.slice(0, 3).join("; ")}.` : "",
    p.location ? `Location: ${p.location}.` : "",
    cleanForEmbedding(p.descriptionText).slice(0, 500),
  ];
  return parts.filter(Boolean).join(" ").slice(0, 2000);
}
function pointText(p: EvidencePoint): string {
  return [p.title, p.org ?? "", cleanForEmbedding(p.text), p.skills.join(", ")].filter(Boolean).join("\n");
}
function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; dot += x * y; na += x * x; nb += y * y; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
function profileVector(c: Posting["candidates"][number]): number[] | null {
  const rows = c.points
    .map((pt) => ({ w: pointWeight(pt as never, new Date("2026-12-03T12:00:00Z")), v: vec(`point|${c.id}|${pt.id}`) }))
    .filter((r): r is { w: number; v: number[] } => r.v != null);
  const total = rows.reduce((s, r) => s + r.w, 0);
  if (!rows.length || total <= 0) return null;
  const dims = rows[0]!.v.length;
  const mean = new Array<number>(dims).fill(0);
  for (const { w, v } of rows) for (let i = 0; i < dims; i++) mean[i]! += (v[i] ?? 0) * (w / total);
  const norm = Math.hypot(...mean);
  return norm > 0 ? mean.map((x) => x / norm) : mean;
}

// ---- bm25 (lexical arm): term stats over all spec documents ------------------------------------------------------------

const stats = corpus(postings.map((p) => specDocument(p.title, p.spec)));
const bm25Of = new Map<string, number>(); // pairId -> bm25(cand, own posting)
for (const p of postings) {
  const docTokens = requirementWords(specDocument(p.title, p.spec));
  for (const c of p.candidates) {
    const query = requirementWords(queryText({
      roleTitles: c.laneTitles,
      skills: [...new Set(c.points.flatMap((pt) => pt.skills))],
      pointTexts: c.points.map((pt) => pt.text),
    }));
    bm25Of.set(c.id, scoreBm25({ docTokens, queryTokens: query, df: stats.df, corpusSize: stats.corpusSize, avgDocLength: stats.avgDocLength }));
  }
}

// ---- per-candidate ranking over all postings ---------------------------------------------------------------------------

// The dense arm uses the calibrated-pipeline embedding text of every job; the lexical arm the same posting's spec document.
const dense: Map<string, number[]> = new Map(); // candidateId -> [per posting]
const lexical: Map<string, number[]> = new Map();
const judged: Map<string, number> = new Map(); // candidateId -> index of its own posting
for (const p of postings) {
  for (const c of p.candidates) {
    const prof = profileVector(c);
    if (!prof) continue;
    const denseRow = postings.map((q) => cosine(prof, vec(`job|${q.id}`)));
    // Lexical over all postings: the query is fixed per candidate, the documents change per posting.
    const lexRow = postings.map((q) => {
      const docTokens = requirementWords(specDocument(q.title, q.spec));
      const query = requirementWords(queryText({
        roleTitles: c.laneTitles,
        skills: [...new Set(c.points.flatMap((pt) => pt.skills))],
        pointTexts: c.points.map((pt) => pt.text),
      }));
      return scoreBm25({ docTokens, queryTokens: query, df: stats.df, corpusSize: stats.corpusSize, avgDocLength: stats.avgDocLength });
    });
    dense.set(c.id, denseRow);
    lexical.set(c.id, lexRow);
    judged.set(c.id, postings.findIndex((q) => q.id === p.id));
  }
}

const minmax = (xs: number[]) => {
  const lo = Math.min(...xs), hi = Math.max(...xs);
  return xs.map((x) => (hi > lo ? (x - lo) / (hi - lo) : 0));
};
const denseN = new Map([...dense].map(([id, row]) => [id, minmax(row)]));
const lexN = new Map([...lexical].map(([id, row]) => [id, minmax(row)]));

/** AUC of one candidate's ordering: the judged posting against every unjudged one. */
function aucFor(id: string, scores: number[]): number {
  const own = judged.get(id)!;
  const rel = scores[own]!;
  let wins = 0, total = 0;
  for (let j = 0; j < scores.length; j++) {
    if (j === own) continue;
    total++;
    wins += rel > scores[j]! ? 1 : rel === scores[j]! ? 0.5 : 0;
  }
  return total ? wins / total : 0.5;
}
function meanAuc(alpha: number, rows: string[]): number {
  let acc = 0, n = 0;
  for (const id of rows) {
    const d = denseN.get(id), l = lexN.get(id);
    if (!d || !l) continue;
    const fused = d.map((x, i) => alpha * x + (1 - alpha) * l[i]!);
    acc += aucFor(id, fused);
    n++;
  }
  return n ? acc / n : 0.5;
}

// Split by posting so the chosen alpha is judged on unseen postings.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rng = mulberry32(SEED);
const postingIds = postings.map((p) => p.id).sort();
const heldOut = new Set(postingIds.filter(() => rng() < 0.2));
const candidateOf = new Map<string, string>(); // candidateId -> postingId
for (const p of postings) for (const c of p.candidates) if (denseN.has(c.id)) candidateOf.set(c.id, p.id);
const trainIds = [...candidateOf.keys()].filter((id) => !heldOut.has(candidateOf.get(id)!));
const testIds = [...candidateOf.keys()].filter((id) => heldOut.has(candidateOf.get(id)!));

let bestAlpha = 1, bestAuc = 0;
for (let alpha = 1; alpha >= 0.4; alpha -= 0.05) {
  const a = meanAuc(alpha, trainIds);
  if (a > bestAuc) { bestAuc = a; bestAlpha = alpha; }
  console.log(`alpha ${alpha.toFixed(2)} (dense weight): train AUC ${a.toFixed(3)}`);
}
console.log(`\ndense-only  AUC: train ${meanAuc(1, trainIds).toFixed(3)}  heldout ${meanAuc(1, testIds).toFixed(3)}`);
console.log(`lexical-only AUC: train ${meanAuc(0, trainIds).toFixed(3)}  heldout ${meanAuc(0, testIds).toFixed(3)}`);
console.log(`fused alpha=${bestAlpha.toFixed(2)}: train ${bestAuc.toFixed(3)}  heldout ${meanAuc(bestAlpha, testIds).toFixed(3)}`);
console.log(`spend: ${ledger.totalUsd().toFixed(3)}`);
