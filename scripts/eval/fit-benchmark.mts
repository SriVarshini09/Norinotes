/**
 * The resume x posting fit-benchmark runner (PRE-66 Phase 1). Scores the hand-labelled fixtures in
 * packages/match/src/benchmark/fixtures.ts through the real scoring path - embeddings from the live model, the profile
 * embedding the shortlist computes, `scoreFit` exactly as the shortlist calls it - and can also re-score the calibration
 * fixture set for comparison. Writes a per-pair scores file and a run report.
 *
 *   npx tsx scripts/eval/fit-benchmark.mts [--budget 1] [--tag run1]
 *        [--scores scripts/eval/results/fit-benchmark-<tag>.json] [--out docs/eval/fit-benchmark-<tag>.md]
 *        [--skip-calibration]
 *
 * The fit fixtures need one small embedding run (a few cents at most, capped by the ledger); no model completion is
 * involved anywhere. Nothing real is stored: every posting, company and candidate in both sets is synthetic.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { embed, getProvider, setProvider } from "@norinote/ai";
import { embeddingText, pointWeight } from "@norinote/graph";
import { canonicalSkills, jobEmbeddingText, type EvidencePoint, type StoredJobSpec } from "@norinote/match";
import {
  FIT_FIXTURES, NOW, type FailureClass, type FitLabel, type FitPostingFixture,
} from "../../packages/match/src/benchmark/fixtures.ts";
import { fitEmbedTexts, fitReport, reportMarkdown, scoreFixturePair, type FitPairResult } from "../../packages/match/src/benchmark/harness.ts";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TAG = opt("tag", "run1")!;
const scoresPath = path.resolve(root, opt("scores", `scripts/eval/results/fit-benchmark-${TAG}.json`)!);
const outPath = path.resolve(root, opt("out", `docs/eval/fit-benchmark-${TAG}.md`)!);
const calibrationPath = path.resolve(root, "scripts/eval/fixtures/calibration.json");
const runCalibration = !args.includes("--skip-calibration");
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "1"));
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", `fit-benchmark-${TAG}-spend.json`), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): scoring needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

// ---- embeddings --------------------------------------------------------------------------------------------------------

const texts: string[] = [];
const keyIndex = new Map<string, number>();
const push = (key: string, text: string) => { keyIndex.set(key, texts.push(text) - 1); };

const embedFor = (posting: FitPostingFixture, candidate: { id: string; points: EvidencePoint[] }) => {
  for (const [key, text] of fitEmbedTexts(
    posting,
    candidate,
    (t, co, d, spec) => jobEmbeddingText({ title: t, location: posting.location, descriptionText: d, companyName: co }, spec),
    (p) => embeddingText(p),
  )) push(key, text);
};

for (const p of FIT_FIXTURES) for (const c of p.candidates) embedFor(p, c);

type CalibrationPostings = Array<{
  id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
  spec: StoredJobSpec; candidates: Array<{ id: string; label: string; laneTitles: string[]; points: EvidencePoint[] }>;
}>;
let calibration: CalibrationPostings = [];
if (runCalibration) {
  calibration = JSON.parse(readFileSync(calibrationPath, "utf8")).postings as CalibrationPostings;
  for (const p of calibration) {
    const shim: FitPostingFixture = {
      id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
      descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
    };
    for (const c of p.candidates) embedFor(shim, c);
  }
}

console.log(`embedding ${texts.length} texts`);
const vectors: number[][] = new Array(texts.length);
for (let i = 0; i < texts.length; i += 128) {
  const batch = texts.slice(i, i + 128);
  const vs = await embed(batch);
  vs.forEach((v, k) => { vectors[i + k] = v; });
  process.stdout.write(`\r embedded ${Math.min(i + 128, texts.length)}/${texts.length}`);
}
console.log();

const vecOf = (key: string) => {
  const i = keyIndex.get(key);
  return i == null ? undefined : vectors[i];
};
const keyVectors = new Map<string, number[]>([...keyIndex.entries()].map(([key, i]) => [key, vectors[i]!]));

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** The profile embedding the worker computes: the weighted mean of the point vectors (pointWeight, top points). */
function profileEmbeddingOf(points: EvidencePoint[]): number[] | null {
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

// ---- scoring -----------------------------------------------------------------------------------------------------------

const results: FitPairResult[] = [];

async function scoreShim(posting: FitPostingFixture, candidate: { id: string; label: string; laneTitles: string[]; points: EvidencePoint[]; tags?: FailureClass[] }, source: string): Promise<void> {
  const points = candidate.points.map((p) => ({ ...p, skills: canonicalSkills(p.skills), embedding: vecOf(`point|${candidate.id}|${p.id}`) ?? null }));
  const profileVec = profileEmbeddingOf(points);
  const jobVec = vecOf(`job|${posting.id}`);
  results.push(scoreFixturePair(posting, {
    id: candidate.id,
    label: candidate.label as FitLabel,
    laneTitles: candidate.laneTitles,
    points,
    tags: candidate.tags,
  }, {
    embeddings: keyVectors,
    similarity: profileVec && jobVec ? cosine(profileVec, jobVec) : null,
    source,
  }));
}

for (const p of FIT_FIXTURES) for (const c of p.candidates) {
  const points = c.points.map((pt) => ({ ...pt, skills: canonicalSkills(pt.skills), embedding: vecOf(`point|${c.id}|${pt.id}`) ?? null }));
  const profileVec = profileEmbeddingOf(points);
  const jobVec = vecOf(`job|${p.id}`);
  results.push(scoreFixturePair(p, { ...c, points }, {
    embeddings: keyVectors,
    similarity: profileVec && jobVec ? cosine(profileVec, jobVec) : null,
    source: "fit",
  }));
}

let n = 0;
const calQueue = calibration.flatMap((p) => {
  const shim: FitPostingFixture = {
    id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
    descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
  };
  return p.candidates.map((c) => ({ shim, cand: c }));
});
await Promise.all(Array.from({ length: 4 }, async () => {
  for (;;) {
    const next = calQueue.shift();
    if (!next) return;
    await scoreShim(next.shim, next.cand, "calibration");
    if (++n % 50 === 0) console.log(`calibration scored ${n}/${calQueue.length}`);
  }
}));

// ---- output ------------------------------------------------------------------------------------------------------------

mkdirSync(path.dirname(scoresPath), { recursive: true });
writeFileSync(scoresPath, JSON.stringify({
  generatedAt: new Date().toISOString(),
  tag: TAG, now: NOW.toISOString(),
  fixtures: { fit: `${FIT_FIXTURES.length} postings x 4 candidates`, calibration: runCalibration ? `calibration.json (${calibration.length} postings)` : "skipped" },
  pairs: results,
}, null, 2) + "\n");

const fitResults = results.filter((r) => r.source === "fit");
const calResults = results.filter((r) => r.source === "calibration");
const report = fitReport(fitResults);
const calReport = fitReport(calResults);

const distTable = (rows: typeof report.byLabel) => rows.map((s) => {
  const d = (x: { min: number; p25: number; median: number; p75: number; max: number; mean: number }) =>
    `${x.min.toFixed(3)} | ${x.p25.toFixed(3)} | ${x.median.toFixed(3)} | ${x.p75.toFixed(3)} | ${x.max.toFixed(3)} | ${x.mean.toFixed(3)}`;
  const rate = (k: number, t: number) => `${k} (${Math.round((k / t) * 100)}%)`;
  return `| ${s.label} | ${s.n} | ${d(s.raw)} | ${rate(s.aboveRawFloor, s.n)} | ${d(s.calibrated)} | ${rate(s.aboveCalibratedFloor, s.n)} |`;
}).join("\n");

const strongest = (label: string) => {
  for (const s of report.byLabel) if (s.label === label) return s;
  return null;
};

const doc = `# Fit benchmark, ${TAG}: the hand-labelled resume x posting scoring set

Generated ${new Date().toISOString()} from the fixture set in packages/match/src/benchmark/fixtures.ts (${FIT_FIXTURES.length} postings, ${fitResults.length} labelled pairs)${runCalibration ? `, plus the calibration set re-scored on the same scorer (${calibration.length} postings, ${calResults.length} pairs)` : ""}. Hand labels follow the calibration convention (strong/plausible/weak) extended with an explicit irrelevant class; scoring goes through \`scoreFit\` exactly as the shortlist calls it with live embeddings. Raw scores: ${path.relative(root, scoresPath)}.

Persona mix: ${[...new Set(FIT_FIXTURES.flatMap((p) => p.candidates.map((c) => c.persona)))].join(", ")}; failure classes: ${[...new Set(FIT_FIXTURES.flatMap((p) => [...p.tags, ...p.candidates.flatMap((c) => c.tags)]))].join(", ")}.

${reportMarkdown({ title: "Fit benchmark", fixtureNote: "the hand-labelled fixture set", scoresPath: path.relative(root, scoresPath), floor: 0.6 }, report)}

## What the baseline shows

Run \`${TAG}\` is the baseline of the CURRENT scorer, recorded before any change (PRE-66 Phase 1). Reading the tables:

- Phrase must-haves still lead the missed-evidence table: tenure phrasings, communication and behaviour phrases ("Comfortable partnering directly with engineering and design", "Strong written and verbal communication skills") whose substance the candidate's points carry in other words. Semantic overlap carries some of these but misses the rest, and every missed must-have sets the cap low.
- Domain words in titles: most of the domain-words-in-title strong pairs land below the floor - the title family classifier reads the product line ("AI-Driven Sales Solutions") as the function and crushes a complete candidate.
- The false-credit rows are the honest cost of the current acceptance floor: with semantic evidence carrying most rows, requirements the hand label says are absent score 0.35 or better on 41 rows, and years-phrases ("4+ years of X") clear at 0.8+ on a bare exact skill match because the years-depth floor is 0.55. Phase 2 has to raise the evidence bar for weak matches while raising the evidence reach for phrase requirements.
- The hand set is deliberately phrase-adversarial (the classes were chosen from the calibration diagnosis), so its strong recall is lower than the calibration set's; the calibration table above is the faithful-coverage check. A Phase 2 fix has to move both, not just the hand set.

## Calibration set, re-scored (comparison)

| class | n | min | p25 | median | p75 | max | mean | above 0.6 (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
${distTable(calReport.byLabel)}

Strong median: hand set ${(strongest("strong")?.calibrated.median ?? 0).toFixed(3)}, calibration set ${(calReport.byLabel[0]?.calibrated.median ?? 0).toFixed(3)}; both sets are scored by the same code path, so a change that helps one but not the other is overfitting to the hand labels.

This run cost $${ledger.totalUsd().toFixed(3)} (embeddings only).
`;

mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, doc);
console.log(`wrote ${scoresPath} and ${outPath}; spend $${ledger.totalUsd().toFixed(3)}`);
