import type { FitLabel, FitPostingFixture, FitCandidateFixture, FailureClass, Persona } from "./fixtures.js";
import { NOW } from "./fixtures.js";
import type { EvidencePoint, QualityLevel, SkillMap, StoredJobSpec } from "../index.js";
import { DEFAULT_MIN_FIT, buildRequirements, matchTargetOf, placeFactor, scoreFit, type FitMapItem } from "../index.js";
import type { ScoreFitArgs, SofteningOptions } from "../fit.js";

/**
 * The fit-benchmark harness: pure measurement over the fixtures in fixtures.ts and (via the runner) over the calibration
 * set. No I/O and no embeddings: the runner computes the vectors and hands them in as maps, which keeps the harness
 * testable without a model key. Every pair is scored through `scoreFit` exactly as the shortlist calls it (same
 * similarity input, the same target, the same place factor), so what the benchmark measures is the production scorer.
 *
 * The harness measures three things, per label class and per failure class:
 * 1. Score distributions (raw fit and the calibrated probability) and where the lane floor lands per class.
 * 2. Precision and recall of the floor treated as a gate: strict (strong vs everything) and union (strong or plausible).
 * 3. A per-requirement evidence audit: did the scorer find the evidence each hand-labelled pair says exists, and did it
 *    stay off the evidence the pair says does not exist.
 */

export type FitPairResult = {
  pairId: string;
  postingId: string;
  label: FitLabel;
  persona: Persona | null;
  source: string;
  tags: FailureClass[];
  fit: number;
  calibrated: number;
  capped: boolean;
  requirementScore: number;
  similarity: number | null;
  alignment: number | null;
  seniority: number;
  quality: QualityLevel;
  requirements: Array<{ requirement: string; mustHave: boolean; score: number; evidence: string; expected?: boolean; gap?: boolean }>;
};

export type EmbedTexts = Array<[key: string, text: string]>;

/** The texts a runner must embed for one pair, keyed `job|<posting>`, `req|<posting>|<text>`, `point|<candidate>|<point>`. */
export function fitEmbedTexts(
  posting: FitPostingFixture,
  candidate: FitScoreCandidate,
  jobEmbeddingText: (title: string, company: string, description: string, spec: StoredJobSpec) => string,
  embeddingText: (p: EvidencePoint) => string,
): EmbedTexts {
  const out: EmbedTexts = [[`job|${posting.id}`, jobEmbeddingText(posting.title, posting.company, posting.descriptionText, posting.spec)]];
  for (const r of specRequirements(posting)) out.push([`req|${posting.id}|${r}`, r]);
  for (const p of candidate.points) out.push([`point|${candidate.id}|${p.id}`, embeddingText(p)]);
  return out;
}

/** Requirement texts scoreFit will build (the same `buildRequirements` call the scoring path makes). */
export function specRequirements(posting: FitPostingFixture): string[] {
  return buildRequirements(posting.spec).map((r) => r.text);
}

/** What scoring needs from a candidate; the hand fixtures give all of it, the calibration set only the first four. */
export type FitScoreCandidate = Pick<FitCandidateFixture, "id" | "label" | "laneTitles" | "points"> &
  Partial<Pick<FitCandidateFixture, "persona" | "resumeText" | "expectedEvidence" | "expectedGaps" | "tags" | "note">>;

export type ScorePairArgs = {
  now?: Date;
  skills?: SkillMap;
  /** Embeddings keyed as `fitEmbedTexts` keys them (job|, req|, point|). */
  embeddings?: ReadonlyMap<string, number[]>;
  similarity?: number | null;
  source?: string;
  /** The maybe pass's softeners (maybe.ts), when the run scores a second look. */
  soften?: SofteningOptions;
};

/** The exact `scoreFit` args the production-shaped scoring of one pair uses (scoreFixturePair builds on this). */
export function scoreFixtureArgs(
  posting: FitPostingFixture,
  candidate: FitScoreCandidate,
  opts: ScorePairArgs = {},
): ScoreFitArgs {
  const now = opts.now ?? NOW;
  const points = candidate.points.map((p) => ({
    ...p,
    embedding: p.embedding ?? opts.embeddings?.get(`point|${candidate.id}|${p.id}`) ?? null,
  }));
  const spec = posting.spec;
  const target = matchTargetOf({ lanes: [{ titles: candidate.laneTitles }], points }, now);
  let vectorMap: Map<string, number[]> | undefined;
  if (opts.embeddings) {
    vectorMap = new Map();
    for (const r of specRequirements(posting)) {
      const v = opts.embeddings.get(`req|${posting.id}|${r}`);
      if (v) vectorMap.set(r, v);
    }
  }
  return {
    spec,
    points,
    vectors: vectorMap,
    similarity: opts.similarity ?? null,
    experienceYears: experienceYearsOf(points, now),
    laneName: posting.laneName,
    jobTitle: posting.title,
    target,
    quality: { heuristic: false, descriptionChars: posting.descriptionText.length },
    placeFactor: placeFactor(posting.location, posting.remote),
    resumeText: candidate.resumeText ?? null,
    now,
    skills: opts.skills,
    soften: opts.soften,
  };
}

/** Score one labelled pair through the production scorer. */
export function scoreFixturePair(
  posting: FitPostingFixture,
  candidate: FitScoreCandidate,
  opts: ScorePairArgs = {},
): FitPairResult {
  const result = scoreFit(scoreFixtureArgs(posting, candidate, opts));
  const expected = new Set(candidate.expectedEvidence ?? []);
  const gaps = new Set(candidate.expectedGaps ?? []);
  return {
    pairId: candidate.id,
    postingId: posting.id,
    label: candidate.label,
    persona: candidate.persona ?? null,
    source: opts.source ?? "fit",
    tags: candidate.tags ?? [],
    fit: result.fit,
    calibrated: result.calibrated,
    capped: result.capped,
    requirementScore: result.requirementScore,
    similarity: opts.similarity ?? null,
    alignment: result.components.alignment,
    seniority: result.components.seniority,
    quality: result.components.quality,
    requirements: result.fitMap.map((e: FitMapItem) => ({
      requirement: e.requirement,
      mustHave: e.mustHave,
      score: e.score,
      evidence: e.evidence,
      expected: expected.has(e.requirement) || undefined,
      gap: gaps.has(e.requirement) || undefined,
    })),
  };
}

/** Total paid role years of a candidate (the profile-level count the shortlist passes in). */
function experienceYearsOf(points: readonly EvidencePoint[], now: Date): number | null {
  const ivs: Array<[number, number]> = [];
  for (const p of points) {
    if (p.kind !== "role") continue;
    const s = yearOf(p.startDate, now);
    const e = p.endDate ? yearOf(p.endDate, now) : yearFraction(now);
    if (s != null) ivs.push([s, Math.max(e ?? s, s)]);
    else if (e != null) ivs.push([e, e]);
  }
  if (!ivs.length) return null;
  const sorted = [...ivs].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [s, e] of sorted) {
    if (cur && s <= cur[1]) cur[1] = Math.max(cur[1], e);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [s, e];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return Math.round(total * 10) / 10;
}

const yearFraction = (d: Date) => d.getUTCFullYear() + d.getUTCMonth() / 12;

function yearOf(d: string | null, now: Date): number | null {
  if (!d || !d.trim()) return null;
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d.trim());
  if (m) return Number(m[1]) + (m[2] ? (Number(m[2]) - 1) / 12 : 0);
  return /present|current/i.test(d) ? yearFraction(now) : null;
}

// ---- metrics -----------------------------------------------------------------------------------------------------------

const pct = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))]! : 0);

export const LABELS: FitLabel[] = ["strong", "plausible", "weak", "irrelevant"];

export type ClassStats = {
  label: FitLabel;
  n: number;
  raw: { min: number; p25: number; median: number; p75: number; max: number; mean: number };
  calibrated: { min: number; p25: number; median: number; p75: number; max: number; mean: number };
  aboveRawFloor: number;
  aboveCalibratedFloor: number;
};

const dist = (xs: number[]) => ({
  min: Math.min(...xs), p25: pct(xs, 0.25), median: pct(xs, 0.5), p75: pct(xs, 0.75), max: Math.max(...xs),
  mean: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000,
});

/** Distribution stats per label class, on both the raw score and the calibrated probability. */
export function classStats(results: readonly FitPairResult[], floor = DEFAULT_MIN_FIT): ClassStats[] {
  const out: ClassStats[] = [];
  for (const label of LABELS) {
    const rows = results.filter((r) => r.label === label);
    if (!rows.length) continue;
    const raw = rows.map((r) => r.fit);
    const cal = rows.map((r) => r.calibrated);
    out.push({
      label, n: rows.length, raw: dist(raw), calibrated: dist(cal),
      aboveRawFloor: raw.filter((x) => x >= floor).length,
      aboveCalibratedFloor: cal.filter((x) => x >= floor).length,
    });
  }
  return out;
}

export type PrStats = ReturnType<typeof pr>;

function pr(results: readonly FitPairResult[], floor: number, key: (r: FitPairResult) => number, positive: (l: FitLabel) => boolean) {
  const pred = results.filter((r) => key(r) >= floor);
  const trueLabeled = pred.filter((r) => positive(r.label)).length;
  const gold = results.filter((r) => positive(r.label));
  const found = gold.filter((r) => key(r) >= floor).length;
  return {
    precision: pred.length ? Math.round((trueLabeled / pred.length) * 1000) / 1000 : 0,
    recall: gold.length ? Math.round((found / gold.length) * 1000) / 1000 : 0,
    tp: trueLabeled, fp: pred.length - trueLabeled, fn: gold.length - found, n: results.length, floor,
  };
}

export type EvidenceAuditRow = {
  requirement: string;
  pairId: string;
  postingId: string;
  label: FitLabel;
  tag: FailureClass | "unspecified";
  expected: boolean;
  scorerScore: number;
  evidence: string;
  outcome: "hit" | "missed" | "false-credit";
};

/**
 * Per-requirement evidence audit over must-haves. A hit is expected evidence the scorer scored at 0.5 or better (its
 * `relevant` bucket); a miss is expected evidence it scored below that; a false credit is evidence it scored at 0.35 or
 * better (the lacking threshold) where the hand label says the candidate does not show it.
 */
export function evidenceAudit(results: readonly FitPairResult[]): EvidenceAuditRow[] {
  const out: EvidenceAuditRow[] = [];
  for (const r of results) {
    for (const req of r.requirements) {
      if (!req.mustHave) continue;
      const tag = (r.tags.filter((t) => t !== "baseline")[0] ?? "unspecified") as FailureClass | "unspecified";
      if (req.expected) {
        out.push({
          requirement: req.requirement, pairId: r.pairId, postingId: r.postingId, label: r.label, tag, expected: true,
          scorerScore: req.score, evidence: req.evidence,
          outcome: req.score >= 0.5 ? "hit" : "missed",
        });
      } else if (req.gap && req.score >= 0.35) {
        out.push({
          requirement: req.requirement, pairId: r.pairId, postingId: r.postingId, label: r.label, tag, expected: false,
          scorerScore: req.score, evidence: req.evidence, outcome: "false-credit",
        });
      }
    }
  }
  return out;
}

export type FitReport = {
  n: number;
  byLabel: ClassStats[];
  prStrictRaw: PrStats;
  prStrictCalibrated: PrStats;
  prUnionRaw: PrStats;
  prUnionCalibrated: PrStats;
  byTag: Array<{ tag: string; pairs: number; strong: number; strongBelow: number; admittedNegatives: number }>;
  audit: EvidenceAuditRow[];
};

/** Everything the report wants, computed once. `floor` is the raw-score gate; the calibrated floor is CALIBRATION. */
export function fitReport(results: readonly FitPairResult[], floor = DEFAULT_MIN_FIT): FitReport {
  const byTagMap = new Map<string, { pairs: number; strong: number; strongBelow: number; admittedNegatives: number }>();
  for (const r of results) {
    for (const tag of r.tags) {
      const row = byTagMap.get(tag) ?? { pairs: 0, strong: 0, strongBelow: 0, admittedNegatives: 0 };
      row.pairs++;
      if (r.label === "strong") {
        row.strong++;
        if (r.calibrated < floor) row.strongBelow++;
      } else if (r.label === "weak" || r.label === "irrelevant") {
        if (r.calibrated >= floor) row.admittedNegatives++;
      }
      byTagMap.set(tag, row);
    }
  }
  return {
    n: results.length,
    byLabel: classStats(results, floor),
    prStrictRaw: pr(results, floor, (r) => r.fit, (l) => l === "strong"),
    prStrictCalibrated: pr(results, floor, (r) => r.calibrated, (l) => l === "strong"),
    prUnionRaw: pr(results, floor, (r) => r.fit, (l) => l === "strong" || l === "plausible"),
    prUnionCalibrated: pr(results, floor, (r) => r.calibrated, (l) => l === "strong" || l === "plausible"),
    byTag: [...byTagMap.entries()].map(([tag, v]) => ({ tag, ...v })).sort((a, b) => b.pairs - a.pairs),
    audit: evidenceAudit(results),
  };
}

// ---- markdown ----------------------------------------------------------------------------------------------------------

const distLine = (s: ClassStats) => {
  const rate = (k: number, n: number) => `${k} (${Math.round((k / n) * 100)}%)`;
  const d = (x: { min: number; p25: number; median: number; p75: number; max: number; mean: number }) =>
    `${x.min.toFixed(3)} | ${x.p25.toFixed(3)} | ${x.median.toFixed(3)} | ${x.p75.toFixed(3)} | ${x.max.toFixed(3)} | ${x.mean.toFixed(3)}`;
  return `| ${s.label} | ${s.n} | ${d(s.raw)} | ${rate(s.aboveRawFloor, s.n)} | ${d(s.calibrated)} | ${rate(s.aboveCalibratedFloor, s.n)} |`;
};

const prLine = (name: string, p: PrStats) =>
  `| ${name} | ${p.precision.toFixed(3)} | ${p.recall.toFixed(3)} | ${p.tp} | ${p.fp} | ${p.fn} |`;

/** The markdown report body for a run (the runner adds the header, reproduction notes and cost). */
export function reportMarkdown(meta: { title: string; fixtureNote: string; scoresPath: string; floor: number }, reports: FitReport): string {
  const audit = reports.audit;
  const missed = audit.filter((a) => a.outcome === "missed");
  const falseCredits = audit.filter((a) => a.outcome === "false-credit");
  const byReq = new Map<string, { n: number; tags: Set<string>; pairs: string[] }>();
  for (const m of missed) {
    const row = byReq.get(m.requirement) ?? { n: 0, tags: new Set(), pairs: [] };
    row.n++;
    row.tags.add(m.tag);
    row.pairs.push(`${m.postingId}-${m.label}`);
    byReq.set(m.requirement, row);
  }
  const missedRows = [...byReq.entries()].sort((a, b) => b[1].n - a[1].n)
    .map(([req, v]) => `| ${req.replaceAll("|", "/")} | ${v.n} | ${[...v.tags].join(", ") || "-"} | ${v.pairs.slice(0, 4).join(", ")}${v.pairs.length > 4 ? ", ..." : ""} |`);

  return `## Label classes

| class | n | min | p25 | median | p75 | max | mean | above ${meta.floor} (raw) | min | p25 | median | p75 | max | mean | above (calibrated) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
${reports.byLabel.map((s) => distLine(s)).join("\n")}

Raw score at/above ${meta.floor} per class; the calibrated column is the probability the production floor reads
(P(strong candidate), see packages/match/src/calibration.ts).

## The floor as a gate (precision / recall)

| gate | precision | recall | tp | fp | fn |
|---|--:|--:|--:|--:|--:|
${prLine("strong admitted, raw score", reports.prStrictRaw)}
${prLine("strong admitted, calibrated", reports.prStrictCalibrated)}
${prLine("strong or plausible admitted, raw score", reports.prUnionRaw)}
${prLine("strong or plausible admitted, calibrated", reports.prUnionCalibrated)}

## Failure classes

| tag | pairs | strong | strong below floor | weak/irrelevant admitted |
|---|--:|--:|--:|--:|
${reports.byTag.map((t) => `| ${t.tag} | ${t.pairs} | ${t.strong} | ${t.strongBelow} | ${t.admittedNegatives} |`).join("\n")}

## Per-requirement evidence audit

Expected evidence: ${audit.filter((a) => a.expected).length} must-have rows across ${new Set(audit.map((a) => a.pairId)).size} pairs; ${audit.filter((a) => a.outcome === "hit").length} scored at 0.5 or better, ${missed.length} missed at the relevant bar (score 0.5 up). False credits (evidence the hand label says is absent, scored at 0.35 or better): ${falseCredits.length}. Missed evidence, most repeated first:

| requirement | missed n | tags | pairs |
|---|--:|---|---|
${missedRows.join("\n")}
`;
}
