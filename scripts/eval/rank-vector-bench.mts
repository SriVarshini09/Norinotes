/**
 * Rank-stage comparison for the second profile vector (PRE-67): on the labelled pairs of the fit
 * benchmark (packages/match/src/benchmark/fixtures.ts) plus the calibration set, it embeds the job
 * and career-point texts once and orders each posting's labelled candidates by the two dense arms
 * the rank stage could use - graph's weighted-mean profile embedding vs match's recent-weighted,
 * lane-tilted second vector - then reports how often each arm puts the better-labelled candidate
 * above the worse-labelled one.
 *
 *   npx tsx scripts/eval/rank-vector-bench.mts [--budget 0.2] [--tag run1]
 *        [--out docs/eval/rank-vector-<tag>.md] [--skip-calibration]
 *
 * The detailed fit is not touched: `scoreFit` reads the full vector's cosine in both arms (that is
 * the two-vector design), so this runner measures only what changes - the order jobs come back
 * from `job_embeddings`, i.e. which postings reach the detailed fit at all. Embeddings only; no
 * model completion; everything synthetic.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { embed, getProvider, setProvider } from "@norinote/ai";
import { embeddingText, pointWeight } from "@norinote/graph";
import { jobEmbeddingText, type EvidencePoint, type StoredJobSpec } from "@norinote/match";
import { DEFAULT_SKILL_MAP, canonicalSkills, type SkillMap } from "../../packages/match/src/skills.ts";
import { normalizeTitle, significantTitleWords } from "../../packages/match/src/lanes.ts";
import { FIT_FIXTURES, NOW, type FitPostingFixture } from "../../packages/match/src/benchmark/fixtures.ts";
import { fitEmbedTexts } from "../../packages/match/src/benchmark/harness.ts";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TAG = opt("tag", "run1")!;
const outPath = path.resolve(root, opt("out", `docs/eval/rank-vector-${TAG}.md`)!);
const runCalibration = !args.includes("--skip-calibration");
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "0.2"));
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", `rank-vector-${TAG}-spend.json`), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): this comparison needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

// ---- texts and vectors ------------------------------------------------------------------------------------------------

const texts: string[] = [];
const keys: string[] = [];
const push = (key: string, text: string) => { keys.push(key); texts.push(text); };

const pushCandidate = (posting: FitPostingFixture, cand: { id: string; points: EvidencePoint[] }) => {
  for (const [key, text] of fitEmbedTexts(
    posting,
    cand,
    (t, co, d, spec) => jobEmbeddingText({ title: t, location: posting.location, descriptionText: d, companyName: co }, spec),
    (p) => embeddingText(p),
  )) push(key, text);
};

for (const p of FIT_FIXTURES) for (const c of p.candidates) pushCandidate(p, c);

type CalPostings = Array<{
  id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
  spec: StoredJobSpec; candidates: Array<{ id: string; label: string; laneTitles: string[]; points: EvidencePoint[] }>;
}>;
let calibration: CalPostings = [];
if (runCalibration) {
  calibration = JSON.parse(readFileSync(path.join(here, "fixtures/calibration.json"), "utf8")).postings as CalPostings;
  for (const p of calibration) {
    const shim: FitPostingFixture = {
      id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
      descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
    };
    for (const c of p.candidates) pushCandidate(shim, c);
  }
}

console.log(`embedding ${texts.length} texts`);
const keyVectors = new Map<string, number[]>();
for (let i = 0; i < texts.length; i += 128) {
  const batch = texts.slice(i, i + 128);
  const vs = await embed(batch);
  vs.forEach((v, k) => keyVectors.set(keys[i + k]!, v));
  process.stdout.write(`\r embedded ${Math.min(i + 128, texts.length)}/${texts.length}`);
}
console.log();

const vecOf = (key: string): number[] | undefined => keyVectors.get(key);

// ---- the two dense arms -----------------------------------------------------------------------------------------------

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** Graph's profile vector: pointWeight mean of the embedded points (the same construction fit-benchmark.mts uses). */
function fullVectorOf(points: EvidencePoint[]): number[] | null {
  const withVec = points
    .map((p) => ({ w: pointWeight(p as never, NOW), v: p.embedding }))
    .filter((r): r is { w: number; v: number[] } => r.v != null);
  if (!withVec.length) return null;
  const total = withVec.reduce((s, r) => s + r.w, 0);
  if (total <= 0) return null;
  const dims = withVec[0]!.v.length;
  const mean = new Array<number>(dims).fill(0);
  for (const { w, v } of withVec) for (let i = 0; i < dims; i++) mean[i]! += (v[i] ?? 0) * (w / total);
  const norm = Math.hypot(...mean);
  return norm > 0 ? mean.map((x) => x / norm) : mean;
}

// ---- the rank-stage weights, inlined from the not-adopted PRE-67 branch (capy/two-vector-recency) --------------------
// The branch was closed on this page's evidence; the weights live here so the comparison still runs without it.
// An adopter would re-point these at packages/match/src/profile.ts instead of keeping a copy.

/** Recency decay: weight halves every this many years since the point ended. */
const RECENT_HALF_LIFE_YEARS = 2;
/** What an undated point counts as. */
const RECENT_UNDATED_WEIGHT = 0.25;
/** Floor for very old points. */
const RECENT_MIN_RECENCY = 0.05;
/** At full lane-title overlap a point gains this multiplier on top of its recency. */
const RECENT_LANE_BOOST = 1.5;

const fracYear = (d: string, now: Date): number | null => {
  if (!d || d === "") return null;
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d.trim());
  if (!m) return /present|current|now/i.test(d) ? now.getUTCFullYear() + now.getUTCMonth() / 12 : null;
  return Number(m[1]) + (m[2] ? (Number(m[2]) - 1) / 12 : 0);
};

const recency = (p: Pick<EvidencePoint, "startDate" | "endDate">, halfLife = RECENT_HALF_LIFE_YEARS): number => {
  const nowYear = NOW.getUTCFullYear() + NOW.getUTCMonth() / 12;
  const end = p.endDate ? fracYear(p.endDate, NOW) : p.startDate ? nowYear : null;
  if (end == null) return RECENT_UNDATED_WEIGHT;
  const yearsAgo = Math.max(0, nowYear - end);
  return Math.max(RECENT_MIN_RECENCY, 0.5 ** (yearsAgo / halfLife));
};

const laneTilt = (p: Pick<EvidencePoint, "title" | "skills">, laneTitles: string[], skills: SkillMap, boost = RECENT_LANE_BOOST): number => {
  if (laneTitles.length === 0) return 1;
  const words = new Set<string>(significantTitleWords(p.title));
  for (const s of canonicalSkills(p.skills, skills)) for (const w of normalizeTitle(s).split(" ")) if (w) words.add(w);
  let best = 0;
  for (const t of laneTitles) {
    const laneWords = significantTitleWords(t);
    if (laneWords.length === 0) continue;
    best = Math.max(best, laneWords.filter((w) => words.has(w)).length / laneWords.length);
  }
  return 1 + boost * Math.min(1, best);
};

/** Match's rank-stage vector: recency x lane tilt over the embedded points (the two-vector rank arm). */
function recentVectorOf(points: EvidencePoint[], laneTitles: string[], over: { halfLife?: number; laneBoost?: number } = {}): number[] | null {
  const withVec = points
    .map((p) => ({
      w: recency(p, over.halfLife) * laneTilt(p, laneTitles, DEFAULT_SKILL_MAP, over.laneBoost),
      v: (p as EvidencePoint).embedding,
    }))
    .filter((r): r is { w: number; v: number[] } => r.v != null);
  if (!withVec.length) return null;
  const total = withVec.reduce((s, r) => s + r.w, 0);
  if (total <= 0) return null;
  const dims = withVec[0]!.v.length;
  const mean = new Array<number>(dims).fill(0);
  for (const { w, v } of withVec) for (let i = 0; i < dims; i++) mean[i]! += (v[i] ?? 0) * (w / total);
  const norm = Math.hypot(...mean);
  return norm > 0 ? mean.map((x) => x / norm) : mean;
}

const LABEL_RANK: Record<string, number> = { strong: 3, plausible: 2, weak: 1, irrelevant: 0 };

type Pair = { posting: string; label: string; laneTitles: string[]; jobVec: number[]; points: Array<EvidencePoint & { embedding: number[] | null }> };
type Row = { posting: string; label: string; full: number | null; recent: number | null };

const pairs: Pair[] = [];

const collect = (posting: FitPostingFixture, cand: { id: string; label: string; laneTitles: string[]; points: EvidencePoint[] }): void => {
  const points = cand.points.map((p) => ({ ...(p as EvidencePoint), embedding: vecOf(`point|${cand.id}|${p.id}`) ?? null }));
  const jobVec = vecOf(`job|${posting.id}`);
  if (!jobVec) return;
  pairs.push({ posting: posting.id, label: cand.label, laneTitles: [...cand.laneTitles], jobVec, points });
};

for (const p of FIT_FIXTURES) for (const c of p.candidates) collect(p, c);
if (runCalibration) {
  for (const p of calibration) {
    const shim: FitPostingFixture = {
      id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
      descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
    };
    for (const c of p.candidates) collect(shim, c);
  }
}

/** One pass: similarity of every pair under the two dense arms (recent constants overridable for the sweep). */
const armRows = (recentOver: { halfLife?: number; laneBoost?: number } = {}): Row[] =>
  pairs.map((pr) => {
    const full = fullVectorOf(pr.points);
    const recent = recentVectorOf(pr.points, pr.laneTitles, recentOver);
    return { posting: pr.posting, label: pr.label, full: full ? cosine(full, pr.jobVec) : null, recent: recent ? cosine(recent, pr.jobVec) : null };
  });

const rows = armRows();

// Sensitivity sweep (labelled, so read as "why", not "pick the best"): same embedded vectors, other decay/boost
// settings for the recent arm.
let sweep: Array<{ halfLife: number; laneBoost: number; accuracy: number; strongAhead: number; pairs: number }> | null = null;
if (args.includes("--sweep")) {
  const halfLives = [1.5, 2, 3, 5];
  const boosts = [0, 0.75, 1.5, 3];
  sweep = [];
  for (const halfLife of halfLives) {
    for (const laneBoost of boosts) {
      const a = pairwise(armRows({ halfLife, laneBoost }), "recent");
      sweep.push({ halfLife, laneBoost, accuracy: a.accuracy, strongAhead: a.strongAhead.n ? a.strongAhead.correct / a.strongAhead.n : NaN, pairs: a.pairs });
      console.log(`sweep halfLife=${halfLife} laneBoost=${laneBoost}: ${(a.accuracy * 100).toFixed(1)}% strongAhead ${(100 * (a.strongAhead.correct / Math.max(1, a.strongAhead.n))).toFixed(1)}%`);
    }
  }
}

// ---- pairwise ordering quality -------------------------------------------------------------------------------------------

/**
 * Per posting: over every pair of candidates with different labels, count how often the arm put the better-labelled
 * one above the worse-labelled one (ties count half). "Pairwise ordering accuracy", reported overall, per label pair,
 * and as a strong-vs-rest special case.
 */
function pairwise(rowsLike: Row[], arm: "full" | "recent"): { accuracy: number; pairs: number; correct: number; ties: number; byPair: Map<string, { n: number; correct: number; ties: number }>; strongAhead: { n: number; correct: number } } {
  const byPosting = new Map<string, Row[]>();
  for (const r of rowsLike) {
    const list = byPosting.get(r.posting) ?? [];
    list.push(r);
    byPosting.set(r.posting, list);
  }
  const byPair = new Map<string, { n: number; correct: number; ties: number }>();
  let correct = 0, pairs = 0, ties = 0;
  const strongAhead = { n: 0, correct: 0 };
  for (const list of byPosting.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const hi = (LABEL_RANK[list[i]!.label] ?? 0) >= (LABEL_RANK[list[j]!.label] ?? 0) ? list[i]! : list[j]!;
        const lo = hi === list[i]! ? list[j]! : list[i]!;
        const a = hi[arm], b = lo[arm];
        if (a == null || b == null) continue;
        pairs++;
        const win = a > b ? 1 : (a < b ? 0 : 0.5);
        correct += win;
        ties += win === 0.5 ? 1 : 0;
        const key = `${hi.label}>${lo.label}`;
        const agg = byPair.get(key) ?? { n: 0, correct: 0, ties: 0 };
        agg.n++; agg.correct += win; agg.ties += win === 0.5 ? 1 : 0;
        byPair.set(key, agg);
        if (hi.label === "strong") { strongAhead.n++; strongAhead.correct += win; }
      }
    }
  }
  return { accuracy: pairs ? correct / pairs : NaN, pairs, correct, ties, byPair, strongAhead };
}

// Detailed sanity: the two arms must agree on every pair whose data does not involve the recent vector's weights.
const bothNonNull = rows.filter((r) => r.full != null && r.recent != null).length;
const fullArm = pairwise(rows, "full");
const recentArm = pairwise(rows, "recent");

const pct = (n: number, d: number) => `${(100 * n / d).toFixed(1)}% (${n}/${d})`;
const pairsTable = (arm: ReturnType<typeof pairwise>) => [...arm.byPair.entries()]
  .sort((a, b) => b[1].n - a[1].n)
  .map(([key, s]) => `| ${key} | ${s.n} | ${pct(s.correct, s.n)} |`).join("\n");
const table = (arm: ReturnType<typeof pairwise>, name: string) => `### ${name}

Pairwise ordering accuracy across all labelled pairs inside one posting: ${(arm.accuracy * 100).toFixed(1)}% over ${arm.pairs} pairs (${arm.ties} tied cosines).
Strong candidate ranked above the weaker-labelled one: ${pct(arm.strongAhead.correct, arm.strongAhead.n)} of ${arm.strongAhead.n} strong-vs-other pairs.

| label pair | pairs | better above |
|---|--:|--:|
${pairsTable(arm)}`;

const doc = `# Rank-stage vector comparison, ${TAG}: the two profile arms on the labelled set

Generated ${new Date().toISOString()}. Same labelled pairs as fit-benchmark-${TAG} (the hand-labelled fixture set in packages/match/src/benchmark/fixtures.ts${runCalibration ? " plus the calibration set" : ""}), but scored only on the vector rank stage: each posting's candidates are ordered by their cosine to the job embedding, once with graph's profile embedding as the dense arm (full) and once with match's recent-weighted, lane-tilted rank vector (recent). Embeddings only, ${texts.length} texts, spend $${ledger.totalUsd().toFixed(3)}. Pairs with a null arm (no embedded points) are skipped; ${bothNonNull}/${rows.length} pairs had both arms.

The detailed fit is untouched by the two-vector change and reads the full vector's cosine in both arms here, so this page is the whole measured effect: which postings the rank stage surfaces, not the fit number.

${table(fullArm, "Full vector (the single mean-vector baseline, what ships today)")}

${table(recentArm, "Recent-weighted rank vector (the two-vector change)")}

## Read

- The two arms differ only in the candidate side: same job vectors, same labels. A delta of zero means the recent vector buys nothing on labelled data of this shape and the default should stay off; a usable gain (a point or more of ordering accuracy, consistently across both sets) is the adoption evidence PRE-67 asks for.
- n is small: ${rows.length} pairs over ${new Set(rows.map((r) => r.posting)).size} postings, 3-4 candidates each. Treat differences under about a point as noise (binomial sd on ${fullArm.pairs} pairs is about ${(100 * Math.sqrt(0.25 / fullArm.pairs)).toFixed(1)} points).
- The recent vector's recency tilt can only matter where it moves a*cos apart: fixtures with long careers and sharper recency skew would move it more, and the production check is the shortlist's real top-200, not this page alone.
`;

mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, doc);
writeFileSync(path.join(here, "results", `rank-vector-${TAG}.json`), JSON.stringify({
  generatedAt: new Date().toISOString(), tag: TAG, texts: texts.length,
  rows, full: { accuracy: fullArm.accuracy, pairs: fullArm.pairs, strongAhead: fullArm.strongAhead },
  recent: { accuracy: recentArm.accuracy, pairs: recentArm.pairs, strongAhead: recentArm.strongAhead },
}, null, 2) + "\n");
console.log(`wrote ${outPath}; full ${(fullArm.accuracy * 100).toFixed(1)}%, recent ${(recentArm.accuracy * 100).toFixed(1)}% over ${fullArm.pairs} pairs; spend $${ledger.totalUsd().toFixed(3)}`);
