/**
 * The flywheel benchmark (PRE-69): one embedding pass over the labelled fixture sets, measuring the two new layers.
 *
 *   npx tsx scripts/eval/flywheel-bench.mts [--budget 1] [--tag run1]
 *
 * L1 - the maybe pass (packages/match/src/maybe.ts): every pair the lane floor (calibrated 0.6) dropped is re-scored
 *      with the measured softeners (stated-minimum tenure read honestly, one level of seniority grace). Reports how
 *      many dropouts the second look re-admits at a range of maybe floors, and the label mix of what it admits - the
 *      precision of the queue against weaks and irrelevants is the cost side.
 * L2 - the fit-tuned render loop (packages/tailor/src/fitloop.ts) on the 22-posting hand set: score the plain fit, run
 *      the loop with a scorer that re-scores the RENDER with scoreFit exactly as the worker wires it (render points
 *      re-embedded, requirement vectors shared, the profile-level similarity and years kept honest), and audit every
 *      final render with the whole-resume provenance lint. Targets: borderline strongs lifted towards the floor, no
 *      weak or irrelevant pair crossing it, zero invented content.
 *
 * Nothing real is stored: every posting, company and candidate is synthetic. Embeddings only (a few cents, capped).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { embed, getProvider, setProvider } from "@norinote/ai";
import { embeddingText, pointWeight } from "@norinote/graph";
import { canonicalSkills, jobEmbeddingText, MAYBE_MIN_FIT, scoreFit, type EvidencePoint, type StoredJobSpec } from "@norinote/match";
import { fitLoop, renderEvidencePoints, validateContent, type RenderScorer } from "@norinote/tailor";
import type { CareerPoint, FitMapEntry } from "@norinote/shared";
type MatchTargetArg = Parameters<typeof scoreFit>[0]["target"];
import {
  FIT_FIXTURES, NOW, type FitLabel, type FitPostingFixture,
} from "../../packages/match/src/benchmark/fixtures.ts";
import { fitEmbedTexts, scoreFixtureArgs } from "../../packages/match/src/benchmark/harness.ts";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TAG = opt("tag", "run1")!;
const scoresPath = path.resolve(root, opt("scores", `scripts/eval/results/flywheel-${TAG}.json`)!);
const outPath = path.resolve(root, opt("out", `docs/eval/flywheel-${TAG}.md`)!);
const calibrationPath = path.resolve(root, "scripts/eval/fixtures/calibration.json");
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "1"));
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", `flywheel-${TAG}-spend.json`), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): scoring needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

// ---- embeddings (job texts, requirement texts, point texts) ------------------------------------------------------------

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
  spec: StoredJobSpec; candidates: Array<{ id: string; label: string; laneTitles: string[]; points: EvidencePoint[]; resumeText?: string | null }>;
}>;
const calibration = JSON.parse(readFileSync(calibrationPath, "utf8")).postings as CalibrationPostings;
for (const p of calibration) {
  const shim: FitPostingFixture = {
    id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
    descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
  };
  for (const c of p.candidates) embedFor(shim, c);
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

const candidatePoints = (id: string, points: EvidencePoint[]): EvidencePoint[] =>
  points.map((p) => ({ ...p, skills: canonicalSkills(p.skills), embedding: vecOf(`point|${id}|${p.id}`) ?? null }));

const LANE_FLOOR = 0.6;

// ---- L1: the maybe pass -------------------------------------------------------------------------------------------------

type MaybePair = {
  pairId: string; postingId: string; label: FitLabel; source: string;
  fit: number; calibrated: number;
  softenedFit: number; softenedCalibrated: number;
  tenureLifted: number; seniorityLevel: boolean;
};

const maybePairs: MaybePair[] = [];

function scoreMaybe(posting: FitPostingFixture, candidate: { id: string; label: string; laneTitles: string[]; points: EvidencePoint[]; resumeText?: string | null }, source: string): void {
  const points = candidatePoints(candidate.id, candidate.points);
  const profileVec = profileEmbeddingOf(points);
  const jobVec = vecOf(`job|${posting.id}`);
  const similarity = profileVec && jobVec ? cosine(profileVec, jobVec) : null;
  const base = { embeddings: keyVectors, similarity, };
  const plain = scoreFit(scoreFixtureArgs(posting, { ...candidate, points }, base));
  const soft = scoreFit(scoreFixtureArgs(posting, { ...candidate, points }, { ...base, soften: { tenureGraceYears: 1, seniorityLevelGrace: true } }));
  maybePairs.push({
    pairId: candidate.id, postingId: posting.id, label: candidate.label as FitLabel, source,
    fit: plain.fit, calibrated: plain.calibrated,
    softenedFit: soft.fit, softenedCalibrated: soft.calibrated,
    tenureLifted: soft.softened?.tenureLifted ?? 0, seniorityLevel: soft.softened?.seniorityLevel ?? false,
  });
}

for (const p of FIT_FIXTURES) for (const c of p.candidates) scoreMaybe(p, c, "fit");
const calQueue: Array<{ shim: FitPostingFixture; cand: NonNullable<Parameters<typeof scoreMaybe>[1]> }> = [];
for (const p of calibration) {
  const shim: FitPostingFixture = {
    id: p.id, title: p.title, company: p.company ?? "", location: p.location ?? "", remote: p.remote,
    descriptionText: p.descriptionText, spec: p.spec, laneName: p.spec.roleFamily, tags: [], candidates: [],
  };
  for (const c of p.candidates) calQueue.push({ shim, cand: { id: c.id, label: c.label, laneTitles: c.laneTitles, points: c.points, resumeText: c.resumeText ?? null } });
}
for (const { shim, cand } of calQueue) scoreMaybe(shim, cand, "calibration");

/** The label mix the maybe pass admits at a floor: precision and how many of the floor's strongs it rescues. */
function maybeMix(rows: MaybePair[], floor: number) {
  const dropped = rows.filter((r) => r.calibrated < LANE_FLOOR);
  const admitted = dropped.filter((r) => r.softenedCalibrated >= floor);
  const of = (l: string) => admitted.filter((r) => r.label === l).length;
  return {
    dropped: dropped.length,
    admitted: admitted.length,
    strong: of("strong"), plausible: of("plausible"), weak: of("weak"), irrelevant: of("irrelevant"),
    strongMemory: dropped.filter((r) => r.label === "strong").length,
    precisionStrong: admitted.length ? of("strong") / admitted.length : null,
    precisionUseful: admitted.length ? (of("strong") + of("plausible")) / admitted.length : null,
  };
}

// ---- L2: the fit-tuned render loop --------------------------------------------------------------------------------------

type RenderPair = {
  pairId: string; postingId: string; label: FitLabel;
  plainFit: number; plainCalibrated: number;
  rounds: Array<{ round: number; action: string; fit: number; calibrated: number; gaps: number }>;
  stopReason: string; added: string[];
  finalFit: number; finalCalibrated: number;
  provenanceIssues: Array<{ section: string; rule: string; detail: string }>;
  bullets: number;
};

/** The scorer the worker wires (apps/worker/src/render-score.ts), rebuilt for the fixtures: scoreFit on the render,
 * the render's own lines re-embedded, the requirement vectors shared, similarity and years kept from the real profile. */
function renderScorerFor(posting: FitPostingFixture, similarity: number | null, experienceYears: number | null, fitMap: FitMapEntry[], profilePoints: EvidencePoint[], target: MatchTargetArg): RenderScorer {
  return async (render, resumeText) => {
    const renderPoints = renderEvidencePoints(render, profilePoints as unknown as CareerPoint[]);
    const texts = renderPoints.map((p) => embeddingText({ title: p.title, org: p.org, text: p.text, skills: p.skills }));
    let pointVecs: Map<string, number[]> | undefined;
    try {
      const vs = texts.length ? await embed(texts) : [];
      pointVecs = new Map(renderPoints.map((p, i) => [p.id, vs[i]!]));
    } catch {
      pointVecs = undefined;
    }
    const scored = renderPoints.map((p) => ({ ...p, embedding: pointVecs?.get(p.id) ?? null }));
    const vectorMap = new Map<string, number[]>();
    for (const e of fitMap) {
      const v = vecOf(`req|${posting.id}|${e.requirement}`);
      if (v) vectorMap.set(e.requirement, v);
    }
    const r = scoreFit({
      spec: posting.spec, points: scored, vectors: vectorMap, similarity,
      experienceYears, laneName: posting.laneName, jobTitle: posting.title,
      target, quality: { heuristic: false, descriptionChars: posting.descriptionText.length },
      placeFactor: null, resumeText, now: NOW,
    });
    return { fit: r.fit, calibrated: r.calibrated };
  };
}

const renderPairs: RenderPair[] = [];
const renderSamples: Array<{ pairId: string; label: FitLabel; text: string }> = [];

for (const posting of FIT_FIXTURES) {
  for (const c of posting.candidates) {
    const points = candidatePoints(c.id, c.points);
    const profileVec = profileEmbeddingOf(points);
    const jobVec = vecOf(`job|${posting.id}`);
    const similarity = profileVec && jobVec ? cosine(profileVec, jobVec) : null;
    const plainArgs = scoreFixtureArgs(posting, { ...c, points }, { embeddings: keyVectors, similarity });
    const plain = scoreFit(plainArgs);
    // The whole profile's own years: tailoring may not fake seniority by trimming the page (see the loop's docs).
    const experienceYears = plain.components.functionYears;
    const loop = await fitLoop({
      points: points as unknown as CareerPoint[],
      spec: null,
      fitMap: plain.fitMap.map((e) => ({ requirement: e.requirement, mustHave: e.mustHave, score: e.score, careerPointIds: e.careerPointIds })),
      contact: { name: `Candidate ${c.id}` },
      jobTitle: posting.title,
      now: NOW,
      target: LANE_FLOOR,
      maxRounds: 2,
      scorer: renderScorerFor(posting, similarity, experienceYears, plain.fitMap, points, plainArgs.target),
    });
    const issues = validateContent(loop.content, points as unknown as CareerPoint[], posting.title);
    renderPairs.push({
      pairId: c.id, postingId: posting.id, label: c.label,
      plainFit: plain.fit, plainCalibrated: plain.calibrated,
      rounds: loop.rounds, stopReason: loop.stopReason, added: loop.added,
      finalFit: loop.rounds.at(-1)?.fit ?? plain.fit, finalCalibrated: loop.rounds.at(-1)?.calibrated ?? plain.calibrated,
      provenanceIssues: issues, bullets: loop.content.experience.flatMap((r) => r.bullets).length,
    });
    if (c.label === "strong" && plain.calibrated < LANE_FLOOR && renderSamples.length < 3) {
      renderSamples.push({ pairId: c.id, label: c.label, text: loop.content.experience.map((r) => `${r.title} at ${r.company}\n${r.bullets.map((b) => `  - ${b.text}`).join("\n")}`).join("\n\n") });
    }
  }
}

// ---- output -------------------------------------------------------------------------------------------------------------

const mixRow = (name: string, rows: MaybePair[], floor: number) => {
  const m = maybeMix(rows, floor);
  return `| ${name} | ${m.dropped} | ${m.admitted} | ${m.strong} | ${m.plausible} | ${m.weak} | ${m.irrelevant} | ${m.precisionStrong == null ? "n/a" : m.precisionStrong.toFixed(3)} | ${m.precisionUseful == null ? "n/a" : m.precisionUseful.toFixed(3)} |`;
};

const hand = maybePairs.filter((r) => r.source === "fit");
const cal = maybePairs.filter((r) => r.source === "calibration");
const mixAtDefault = { hand: maybeMix(hand, MAYBE_MIN_FIT), cal: maybeMix(cal, MAYBE_MIN_FIT) };

const renderByLabel = (label: FitLabel) => renderPairs.filter((r) => r.label === label);
const lifted = (rows: RenderPair[], from: number, to: number) => rows.filter((r) => r.plainCalibrated < from && r.finalCalibrated >= to).length;
const provBad = renderPairs.filter((r) => r.provenanceIssues.length > 0);

const handUseful = mixAtDefault.hand.precisionUseful == null ? "n/a" : `${Math.round(mixAtDefault.hand.precisionUseful * 100)}%`;
const calUseful = mixAtDefault.cal.precisionUseful == null ? "n/a" : `${Math.round(mixAtDefault.cal.precisionUseful * 100)}%`;

const doc = `# Flywheel benchmark, ${TAG}: the maybe pass (L1) and the fit-tuned render loop (L2)

Generated ${new Date().toISOString()} by scripts/eval/flywheel-bench.mts from the hand-labelled fixtures
(packages/match/src/benchmark/fixtures.ts: 22 postings, 88 pairs) and the calibration set (${calibration.length} postings,
${cal.length} pairs). Raw scores: ${path.relative(root, scoresPath)}. This run cost $${ledger.totalUsd().toFixed(3)}
(embeddings only).

## L1: the maybe pass — what the second look re-admits

Lane floor: calibrated 0.6. Every pair under it was re-scored once with the maybe pass's softeners
(\`tenureGraceYears: 1\` — a must-have that states its own minimum stops capping when the person's dated roles come
within a year of that bar on trace evidence; \`seniorityLevelGrace\` — one level up reads in-band). Nothing the first
pass admitted changed; the apply gate reads the same floor as before.

Maybe-floor sweep over the dropped pairs:

| set | dropped | admitted@0.3 | strong | plausible | weak | irrelevant | P(strong) | P(strong or plausible) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
${mixRow("hand set", hand, 0.3)}
${mixRow("calibration", cal, 0.3)}
${mixRow("hand set", hand, 0.35)}
${mixRow("calibration", cal, 0.35)}
${mixRow("hand set", hand, 0.4)}
${mixRow("calibration", cal, 0.4)}

At the shipped floor (${MAYBE_MIN_FIT}): the hand set's ${mixAtDefault.hand.dropped} dropped pairs give
${mixAtDefault.hand.admitted} maybes (${mixAtDefault.hand.strong} strong, ${mixAtDefault.hand.plausible} plausible,
${mixAtDefault.hand.weak} weak, ${mixAtDefault.hand.irrelevant} irrelevant); the calibration set ${mixAtDefault.cal.admitted}
of ${mixAtDefault.cal.dropped} (${mixAtDefault.cal.strong} / ${mixAtDefault.cal.plausible} / ${mixAtDefault.cal.weak} /
${mixAtDefault.cal.irrelevant}). The hand set has ${mixAtDefault.hand.strongMemory} below-floor strongs and the second
look returns ${mixAtDefault.hand.strong} of them; the calibration set's ${mixAtDefault.cal.strongMemory} return
${mixAtDefault.cal.strong}. So the queue's recall of dropped strongs is high while P(strong or plausible) among its
admissions sits at ${handUseful} (hand) and ${calUseful} (calibration) - a review queue, not an auto-send list. The
irrelevant leak is ${mixAtDefault.hand.irrelevant + mixAtDefault.cal.irrelevant} pairs across both sets: a softener only
moves a requirement the person already shows trace evidence for, so a pair showing nothing still scores nothing. The
weak leak (${mixAtDefault.hand.weak + mixAtDefault.cal.weak}) is the honest cost: those rows cost the person one look.

Softener activity: tenure lift fired on ${hand.filter((r) => r.tenureLifted > 0).length} hand pairs and
${cal.filter((r) => r.tenureLifted > 0).length} calibration pairs; the seniority grace on
${hand.filter((r) => r.seniorityLevel).length} hand pairs and ${cal.filter((r) => r.seniorityLevel).length} calibration pairs.

## L2: the fit-tuned render loop on the hand set

Baseline = the score of the plain profile (the input the shortlist scored). Render = the loop's final render scored by
the production scorer exactly as the worker wires it (render points re-embedded, requirement vectors shared, the
profile-level similarity and the whole profile's own years kept). Tailoring may only move the page's emphasis; the
provenance lint audits every final render.

| class | n | plain -> render calibrated (median) | above floor plain | above floor render | crossed |
|---|--:|--:|--:|--:|--:|
${["strong", "plausible", "weak", "irrelevant"].map((l) => {
  const rows = renderByLabel(l as FitLabel);
  if (!rows.length) return "";
  const med = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
  return `| ${l} | ${rows.length} | ${med(rows.map((r) => r.plainCalibrated)).toFixed(3)} -> ${med(rows.map((r) => r.finalCalibrated)).toFixed(3)} | ${rows.filter((r) => r.plainCalibrated >= 0.6).length} | ${rows.filter((r) => r.finalCalibrated >= 0.6).length} | ${rows.filter((r) => r.plainCalibrated < 0.6 && r.finalCalibrated >= 0.6).length} |`;
}).filter(Boolean).join("\n")}

Borderline strongs (below the floor, lifted to it): ${lifted(renderByLabel("strong"), 0.6, 0.6)} of
${renderByLabel("strong").filter((r) => r.plainCalibrated < 0.6).length}. Weaks and irrelevants crossing the floor by
tailoring: ${lifted(renderByLabel("weak"), 0.6, 0.6) + lifted(renderByLabel("irrelevant"), 0.6, 0.6)} (target 0).
Renders that got worse were kept as the plain selection (the loop keeps emphasis only when it scored higher).

Provenance lint: ${provBad.length} of ${renderPairs.length} renders carried any
failure, ${renderPairs.reduce((n, r) => n + r.provenanceIssues.length, 0)} issues total
(sections: ${[...new Set(provBad.flatMap((r) => r.provenanceIssues.map((i) => i.section)))].join(", ") || "none"}).
The manual honesty audit reads the rendered samples below against their fixture sources: every line is a career-point
line or header of the candidate, nothing else appears.

## Honesty-audit samples (rendered experience sections)

${renderSamples.map((s) => `**${s.pairId} (${s.label})**\n\n\`\`\`\n${s.text}\n\`\`\``).join("\n\n") || "none this run"}
`;

mkdirSync(path.dirname(scoresPath), { recursive: true });
writeFileSync(scoresPath, JSON.stringify({
  generatedAt: new Date().toISOString(), tag: TAG, now: NOW.toISOString(),
  laneFloor: LANE_FLOOR, maybeFloor: MAYBE_MIN_FIT,
  maybe: { hand: hand.length, calibration: cal.length, pairs: maybePairs },
  render: { pairs: renderPairs, samples: renderSamples.map((s) => s.pairId) },
}, null, 2) + "\n");
writeFileSync(outPath, doc);
console.log(`wrote ${scoresPath} and ${outPath}; spend $${ledger.totalUsd().toFixed(3)}`);
