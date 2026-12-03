import { z } from "zod";
import type { SQL } from "drizzle-orm";
import { AiUnavailableError, complete, embed } from "@norinote/ai";
import {
  and, applications, asc, careerPointEmbeddings, careerPoints, companies, cosineDistance, desc, eq, freshJobSql, inArray, isNotNull, isNull, jobEmbeddings, jobSpecs, jobs, lanes,
  MAX_JOB_AGE_HOURS, notInArray, or, shortlist, sql, type Db,
} from "@norinote/db";
import { profileEmbedding } from "@norinote/graph";
import { isSkippedCompany } from "@norinote/shared";
import { matchTargetOf, widenedTooFar, type MatchTarget } from "./alignment.js";
import { calibrateFit } from "./calibration.js";
import { buildRequirements, relevantYears, requirementTexts, requirementWords, scoreFit, type FitMapItem, type FitResult, type QualityLevel } from "./fit.js";
import { MAYBE_LIMIT, MAYBE_MIN_FIT, scoreMaybeFit } from "./maybe.js";
import { withReason } from "./reasons.js";
import { checkGates } from "./gates.js";
import { heuristicSpec } from "./heuristic-spec.js";
import { engineJobSql } from "./engine.js";
import { inlineLanesFitSql, laneFitsSql, locationFits, locationFitsSql, matchingLanes, type JobLike, type LaneLike } from "./lanes.js";
import { HYBRID_DENSE_ALPHA, HYBRID_OVERSAMPLE, corpus, normaliseScores, queryText, scoreBm25, specDocument } from "./bm25.js";
import { lexicalOverlap, lexicalProfile, lexicalSimilarity } from "./lexical.js";
import { warnSwallowed } from "./log.js";
import { applyGhostPenalty } from "./ghost.js";
import { applyOutcomeLearning } from "./outcome-learning.js";
import { placeFactor } from "./location.js";
import { applySkipFeedback } from "./skip-feedback.js";
import { loadMatchProfile, type MatchProfile } from "./profile.js";
import { rolePool } from "./roles.js";
import { DEFAULT_SKILL_MAP, type SkillMap } from "./skills.js";
import { SPEC_VERSION, type StoredJobSpec } from "./understand.js";
import {
  WIDEN_MIN_FIT, WIDEN_TARGET, loadRemoteExcluded, loadTemporaryLane, widenedReason, wideningPlan, type SimpleLane, type WidenedBy, type WideningStep,
} from "./widen.js";

/** At most this many pages of `candidates` vector-ranked lane jobs are scored before the shortlist widens. */
const LANE_PAGES = 3;
/** Dense window cap for one fusion: beyond this the over-fetch stops paying for its spec reads. */
const HYBRID_MAX_SCAN = 400;
const EMBED_BATCH = 256;
const EMBED_CONCURRENCY = 4;

export type EmbedFn = (texts: string[]) => Promise<number[][]>;

export type ExplainOptions = {
  /** How many of the best matches get the one-sentence "why this fits" line. Default 3. */
  top?: number;
};

export type MatchOptions = {
  now: Date;
  /** Max shortlist rows written per run. Default 20. */
  limit?: number;
  skills?: SkillMap;
  /** Embeds requirement texts. Default: `embed` from @norinote/ai (no user, so no budget is charged). */
  embedFn?: EmbedFn;
  /** Off unless given. One small-model call per listed match, charged to the user's budget; failures are ignored. */
  explain?: ExplainOptions;
  /**
   * The engine scope (ENGINE_ATS). When set, candidates are the scope's jobs in the person's places (any title, ranked by
   * closeness to their graph and scored on evidence) instead of jobs whose title fits a role; widening is off.
   */
  engineAts?: readonly string[] | null;
};

export type BuildShortlistOptions = MatchOptions & {
  /**
   * The user's profile vector: graph's `profileEmbedding`, the same one matchNewJobs uses. Null when the user has none (the AI
   * service was unavailable): every job is then ranked by skill overlap instead of vector similarity.
   */
  profileEmbedding: number[] | null;
  /** How many vector-ranked jobs get the detailed fit. Default 200. Up to the same number of lexically ranked jobs (spec, no embedding) may be added. */
  candidates?: number;
  /** Widen the shortlist (adjacent titles, remote, role pool) when the lanes give fewer than 20 candidates. Default true. */
  widen?: boolean;
};

export type ShortlistCandidate = {
  jobId: string;
  /** The calibrated probability P(strong) — what the lane floor, the dashboard and the decisions read. */
  fit: number;
  fitMap: FitMapItem[];
  reasons: string[];
  /** Cosine similarity between the profile and the job. */
  similarity: number;
  /** Set when the job is here because the shortlist was widened (it does not fit the user's lanes as written). */
  widenedBy?: WidenedBy | null;
  /** How far the spec can be trusted: 1 for a full posting read by the model, down to 0.7 for a job without a description. */
  confidence?: number;
  /** The ranking key: fit x confidence plus a small bonus for fresh postings. */
  rankScore?: number;
};

export type MatchStats = {
  /** Jobs that came out of the SQL filter and vector rank. */
  considered: number;
  /** Their ids, nearest to the profile first. */
  candidateIds: string[];
  /** Candidates without a stored spec yet (understand has not finished). */
  withoutSpec: number;
  /** Candidates ranked by skill overlap instead of vector similarity (no job embedding, or no profile embedding). */
  lexical: number;
  /** Candidates that passed the gates and were scored. */
  scored: number;
  gated: Array<{ jobId: string; reasons: string[] }>;
  belowMinFit: number;
  /** Rows inserted or refreshed. Dismissed and applied rows are never touched. */
  saved: number;
  /** Maybe rows written this run: postings the lane floor dropped but the maybe pass (maybe.ts) put in the review queue. */
  maybes: number;
  items: ShortlistCandidate[];
  /** Shortlist candidates the lanes themselves produced (after gates and minimum fit), before any widening. */
  laneMatches: number;
  /** The jobs added by widening, in ladder order. */
  widened: Array<{ jobId: string; by: WidenedBy }>;
  /** True when the role-family pool contributed. */
  poolUsed: boolean;
  /** True when the user had no lane and one was derived from their career points. */
  temporaryLane: boolean;
};

type CandidateJob = {
  jobId: string;
  title: string;
  location: string | null;
  remote: boolean;
  companyName: string | null;
  similarity: number;
  /** True when `similarity` is a skill-overlap stand-in, not a cosine similarity. */
  lexical?: boolean;
  /** Widening only: the posting text (for a heuristic spec when the job has none) and whether similarity is still to be computed by skill overlap. */
  description?: string;
  rankLexically?: boolean;
  /** Length of the posting text (null: unknown). Jobs without one are capped and ranked after described ones. */
  descriptionChars?: number | null;
  /** Posted, else first seen. */
  recency?: Date | null;
};

/** SQL for the columns every candidate query reads besides the basics. */
const descriptionCharsSql = () => sql<number>`length(${jobs.descriptionText})`.mapWith(Number);
const recencySql = () => sql<string>`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`.mapWith((v) => (v == null ? null : new Date(v as string)));

// ---- shared SQL conditions --------------------------------------------------------------------------------------------

/** Open, not blocked, and posted within the last 7 days (see `freshJobSql`). */
export function openAndFreshSql(now: Date) {
  return and(isNull(jobs.closedAt), eq(companies.blocked, false), freshJobSql(now));
}

/** The user has not already dismissed, applied to, or started an application for this job. A `maybe` row does not stop
 * the job being re-scored: the second look runs every time, so a job that reads above the lane floor later is promoted
 * out of the queue (`maybe -> new`). */
function notActedOnSql(userId: SqlUser) {
  return and(
    sql`NOT EXISTS (SELECT 1 FROM ${shortlist} WHERE ${shortlist.userId} = ${userId} AND ${shortlist.jobId} = ${jobs.id} AND ${shortlist.status} <> 'new' AND ${shortlist.status} <> 'maybe')`,
    sql`NOT EXISTS (SELECT 1 FROM ${applications} WHERE ${applications.userId} = ${userId} AND ${applications.jobId} = ${jobs.id})`,
  );
}
type SqlUser = string | typeof lanes.userId;

// ---- requirement embeddings -------------------------------------------------------------------------------------------

const vectorCache = new Map<string, number[]>();
const VECTOR_CACHE_MAX = 20_000;

/**
 * Embeds each distinct requirement text once (cached across users and runs), in batches. When the AI service is
 * unavailable the vectors found so far are returned: a requirement without one is scored on skills alone.
 */
async function requirementVectors(texts: readonly string[], embedFn: EmbedFn): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  const missing: string[] = [];
  for (const t of new Set(texts)) {
    const hit = vectorCache.get(t);
    if (hit) out.set(t, hit);
    else missing.push(t);
  }
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += EMBED_BATCH) batches.push(missing.slice(i, i + EMBED_BATCH));
  // A few batches at a time: one round trip per EMBED_CONCURRENCY batches instead of one per batch.
  for (let i = 0; i < batches.length; i += EMBED_CONCURRENCY) {
    const group = batches.slice(i, i + EMBED_CONCURRENCY);
    let results: number[][][];
    try {
      results = await Promise.all(group.map((b) => embedFn(b)));
    } catch (e) {
      if (e instanceof AiUnavailableError) return out;
      throw e;
    }
    group.forEach((batch, g) => batch.forEach((t, j) => {
      const v = results[g]![j];
      if (!v) return;
      if (vectorCache.size >= VECTOR_CACHE_MAX) vectorCache.clear();
      vectorCache.set(t, v);
      out.set(t, v);
    }));
  }
  return out;
}

/** Forget cached requirement embeddings (tests). */
export function clearRequirementVectorCache(): void {
  vectorCache.clear();
}

// ---- detailed fit and save --------------------------------------------------------------------------------------------

type LoadedSpec = { spec: StoredJobSpec; heuristic: boolean };

async function loadSpecs(db: Db, jobIds: readonly string[]): Promise<Map<string, LoadedSpec>> {
  const out = new Map<string, LoadedSpec>();
  if (jobIds.length === 0) return out;
  const rows = await db.select({ jobId: jobSpecs.jobId, version: jobSpecs.version, spec: jobSpecs.spec, model: jobSpecs.model })
    .from(jobSpecs).where(inArray(jobSpecs.jobId, [...jobIds])).orderBy(asc(jobSpecs.version));
  // Ascending, so the newest version wins. A spec below the current version, or written without a model, is heuristic.
  for (const r of rows) out.set(r.jobId, { spec: r.spec as StoredJobSpec, heuristic: r.model === "heuristic" || r.version < SPEC_VERSION });
  return out;
}

/** Whether a person's listed jobs were read with the AI (`full`) or mostly without it (`basic`). */
export type ShortlistReading = "full" | "basic";

/**
 * How the listed jobs were read, from stored data: a job counts as read without the AI when its newest spec is heuristic
 * (or it has none), or it has no embedding, or the person has no embedded career points (both rank by skill overlap
 * then). `basic` when more than half of the jobs were read that way; an empty list is `full`.
 */
export async function shortlistReading(db: Db, userId: string, jobIds: readonly string[]): Promise<ShortlistReading> {
  if (jobIds.length === 0) return "full";
  const [embedded] = await db.select({ id: careerPointEmbeddings.careerPointId }).from(careerPointEmbeddings).where(eq(careerPointEmbeddings.userId, userId)).limit(1);
  if (!embedded) return "basic";
  const specs = await loadSpecs(db, jobIds);
  const withEmbedding = new Set((await db.select({ jobId: jobEmbeddings.jobId }).from(jobEmbeddings).where(inArray(jobEmbeddings.jobId, [...jobIds]))).map((r) => r.jobId));
  const basic = jobIds.filter((id) => !withEmbedding.has(id) || (specs.get(id)?.heuristic ?? true)).length;
  return basic * 2 > jobIds.length ? "basic" : "full";
}

// ---- ranking ----------------------------------------------------------------------------------------------------------

/** At most this much is added to the ranking key of a job posted just now, nothing at the 7-day limit (`MAX_JOB_AGE_HOURS`), so newer jobs rank a little higher. */
const RECENCY_BONUS = 0.03;
const RECENCY_HOURS = MAX_JOB_AGE_HOURS;

/** fit x confidence plus a small bonus for fresh postings. */
export function rankScore(fit: number, confidence: number, recency: Date | null | undefined, now: Date): number {
  const age = recency ? Math.max(0, (now.getTime() - recency.getTime()) / 3_600_000) : RECENCY_HOURS;
  return Math.round((fit * confidence + RECENCY_BONUS * Math.max(0, 1 - age / RECENCY_HOURS)) * 10000) / 10000;
}

/** Jobs with a real spec (read by the model from a real posting) come before the rest, whatever their score. */
const wellSpecified = (q: QualityLevel) => q === "full" || q === "thin";

type Rankable = { rankScore?: number; fit: number; similarity: number; quality?: QualityLevel };

/** Well-specified first, then by ranking key, fit and similarity. */
export function byRank(a: Rankable, b: Rankable): number {
  const qa = a.quality ? Number(wellSpecified(a.quality)) : 1;
  const qb = b.quality ? Number(wellSpecified(b.quality)) : 1;
  return qb - qa || (b.rankScore ?? b.fit) - (a.rankScore ?? a.fit) || b.fit - a.fit || b.similarity - a.similarity;
}

const WHY_SYSTEM = "You write one short sentence (at most 25 words) telling a job seeker why a job fits them. Use only the facts given. No hype, no second-guessing, no quotes.";
const Why = z.object({ line: z.string() });

async function explainTop(db: Db, profile: MatchProfile, items: Array<ShortlistCandidate & { title: string; companyName: string | null }>, top: number): Promise<void> {
  const prefix = `The job seeker's evidence:\n${profile.points.slice(0, 12).map((p) => `- ${p.title}${p.org ? ` at ${p.org}` : ""}: ${p.skills.slice(0, 6).join(", ")}`).join("\n")}`;
  for (const item of items.slice(0, top)) {
    const input = `Job: ${item.title}${item.companyName ? ` at ${item.companyName}` : ""}\nFit: ${Math.round(item.fit * 100)}%\n${item.fitMap.slice(0, 6).map((e) => `- ${e.requirement}: ${e.note}`).join("\n")}`;
    try {
      const res = await complete({ tier: "small", system: WHY_SYSTEM, prefix, input, schema: Why, schemaName: "why_fits", strict: true, userId: profile.userId, db, maxOutputTokens: 80 });
      const line = res.output.line.replace(/\s+/g, " ").trim().slice(0, 240);
      if (line && line !== "fake") item.reasons = withReason(item.reasons, line, 0);
    } catch (err) {
      // Over budget or a model error: the deterministic reasons stand.
      warnSwallowed("match.explain_failed", err);
      return;
    }
  }
}

export type ShortlistRow = Pick<ShortlistCandidate, "jobId" | "fit" | "fitMap" | "reasons">;

/**
 * Insert rows as `new`, or refresh the fit, fit map and reasons of a row that is still `new`. A dismissed or applied row is
 * never touched, so a rebuild cannot bring back what the user already dealt with. Returns how many rows were written.
 */
export async function saveShortlistRows(db: Db, userId: string, rows: readonly ShortlistRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const saved = await db.insert(shortlist)
    .values(rows.map((r) => ({ userId, jobId: r.jobId, fit: r.fit, fitMap: r.fitMap, reasons: r.reasons, status: "new" as const })))
    .onConflictDoUpdate({
      target: [shortlist.userId, shortlist.jobId],
      set: { fit: sql`excluded.fit`, fitMap: sql`excluded.fit_map`, reasons: sql`excluded.reasons` },
      setWhere: eq(shortlist.status, "new"),
    })
    .returning({ jobId: shortlist.jobId });
  return saved.length;
}

/**
 * The maybe pass's rows (maybe.ts): new rows go in as `maybe`; a row that is already a maybe gets its fit and reasons
 * refreshed. Rows on Today, and rows the person dismissed or applied to, stay exactly as they are - a softened score
 * never touches the main list, and a dismissed maybe stays dismissed.
 */
export async function saveMaybeRows(db: Db, userId: string, rows: readonly MaybeRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const picked = [...rows].sort((a, b) => b.fit - a.fit).slice(0, MAYBE_LIMIT);
  const saved = await db.insert(shortlist)
    .values(picked.map((r) => ({ userId, jobId: r.jobId, fit: r.fit, fitMap: r.fitMap, reasons: r.reasons, status: "maybe" as const })))
    .onConflictDoUpdate({
      target: [shortlist.userId, shortlist.jobId],
      set: { fit: sql`excluded.fit`, fitMap: sql`excluded.fit_map`, reasons: sql`excluded.reasons` },
      setWhere: eq(shortlist.status, "maybe"),
    })
    .returning({ jobId: shortlist.jobId });
  return saved.length;
}

/** A job this run scored back above the lane floor leaves its maybe row for Today (`maybe -> new`, the machine's own move). */
async function promoteMaybeRows(db: Db, userId: string, jobIds: readonly string[]): Promise<void> {
  if (jobIds.length === 0) return;
  await db.update(shortlist).set({ status: "new" })
    .where(and(eq(shortlist.userId, userId), eq(shortlist.status, "maybe"), inArray(shortlist.jobId, [...jobIds])));
}

type ScoredItem = ShortlistCandidate & { title: string; companyName: string | null; quality?: QualityLevel; recency?: Date | null };

/** Maybe rows save as `maybe`, best first, at most `MAYBE_LIMIT` of them: a queue the person can actually read. */
type MaybeRow = { jobId: string; fit: number; fitMap: FitMapItem[]; reasons: string[] };

type ScoreOptions = {
  /** The profile the gates run against when the lanes in force differ from `profile.lanes` (temporary and widened lanes). */
  gateProfile?: MatchProfile;
  /**
   * Widening: instead of the lane minimum, a candidate must clear the widening floor (`WIDEN_MIN_FIT`, or a lower lane
   * minimum the user chose). A candidate that fits the user's own lanes and is fresh enough to be a lane match still needs
   * the lane minimum: widening never re-admits a lane job under a lower bar. Gates still apply.
   */
  widened?: boolean;
  /** Widening: a job without a stored spec is read with the heuristic spec in memory, and candidates flagged `rankLexically` get a skill-overlap similarity. */
  heuristic?: boolean;
};

type ScoreResult = {
  scored: ScoredItem[]; withoutSpec: number; gated: Array<{ jobId: string; reasons: string[] }>; belowMinFit: number; scoredCount: number;
  /** Candidates that were scored but fell below the bar: widening must not bring them back. */
  belowMinFitIds: string[];
  /** The floor's dropouts that the maybe pass re-admitted for the person's review (empty on widened runs). */
  maybes: ScoredItem[];
};

/** Gates, then the detailed fit, for each candidate. Nothing is saved. Sorted well-specified first, then by `rankScore`. */
async function scoreCandidates(db: Db, profile: MatchProfile, candidates: CandidateJob[], opts: MatchOptions, so: ScoreOptions = {}): Promise<ScoreResult> {
  const skills = opts.skills ?? DEFAULT_SKILL_MAP;
  const gateProfile = so.gateProfile ?? profile;
  const target: MatchTarget = matchTargetOf(profile, opts.now);
  const stored = await loadSpecs(db, candidates.map((c) => c.jobId));
  const specs = new Map<string, LoadedSpec>();
  for (const c of candidates) {
    const spec = stored.get(c.jobId)
      ?? (so.heuristic ? { spec: heuristicSpec({ title: c.title, descriptionText: c.description ?? "", location: c.location, remote: c.remote }, skills), heuristic: true } : undefined);
    if (spec) specs.set(c.jobId, spec);
  }
  const out: ScoreResult = { scored: [], withoutSpec: 0, gated: [], belowMinFit: 0, scoredCount: 0, belowMinFitIds: [], maybes: [] };
  /** Dropouts the maybe pass re-examines after the scoring loop (plain lane scoring only). */
  const maybePool: CandidateJob[] = [];
  const withSpec = candidates.filter((c) => specs.has(c.jobId));
  out.withoutSpec = candidates.length - withSpec.length;
  // Gates first: requirement texts are embedded only for jobs that can reach the shortlist.
  const passed: CandidateJob[] = [];
  for (const c of withSpec) {
    if (profile.skipCompanies && isSkippedCompany(profile.skipCompanies, c.companyName)) { out.gated.push({ jobId: c.jobId, reasons: ["A company you skip"] }); continue; }
    const gate = checkGates(specs.get(c.jobId)!.spec, gateProfile, { title: c.title, location: c.location, remote: c.remote }, { now: opts.now });
    if (gate.ok) passed.push(c);
    else out.gated.push({ jobId: c.jobId, reasons: gate.reasons });
  }
  const vectors = await requirementVectors(
    passed.flatMap((c) => requirementTexts(buildRequirements(specs.get(c.jobId)!.spec, skills))),
    opts.embedFn ?? ((texts) => embed(texts)),
  );
  const lp = passed.some((c) => c.rankLexically) ? lexicalProfile(profile.points, skills) : null;
  const laneFloor = Math.min(...profile.lanes.map((l) => l.minFit), 1);
  const widenFloor = Math.min(WIDEN_MIN_FIT, laneFloor);
  const freshSince = opts.now.getTime() - MAX_JOB_AGE_HOURS * 3_600_000;

  for (const c of passed) {
    const { spec, heuristic } = specs.get(c.jobId)!;
    const fitLanes = matchingLanes(gateProfile.lanes, c);
    let minFit: number;
    if (so.widened) {
      const ownLanes = matchingLanes(profile.lanes, c);
      const laneJob = ownLanes.length > 0 && (c.recency == null || c.recency.getTime() >= freshSince);
      minFit = laneJob ? Math.min(...ownLanes.map((l) => l.minFit)) : widenFloor;
      // Widened rows only: nothing more than one level above the user, nothing from another function without a shared core word.
      if (!laneJob && widenedTooFar(c.title, spec, target, relevantYears(profile.points, c.title, opts.now, profile.experienceYears))) {
        out.belowMinFit++;
        out.belowMinFitIds.push(c.jobId);
        continue;
      }
    } else {
      minFit = Math.min(...(fitLanes.length > 0 ? fitLanes : gateProfile.lanes).map((l) => l.minFit), 1);
    }
    const similarity = c.rankLexically && lp ? lexicalSimilarity(lexicalOverlap({ title: c.title, spec }, lp, skills)) : c.similarity;
    const descriptionChars = c.descriptionChars ?? (c.description != null ? c.description.length : null);
    const result = scoreFit({
      spec, points: profile.points, vectors, similarity, experienceYears: profile.experienceYears,
      laneName: fitLanes[0]?.name ?? null, now: opts.now, skills,
      jobTitle: c.title, target, quality: { heuristic, descriptionChars }, placeFactor: placeFactor(c.location, c.remote), resumeText: profile.resumeText,
    });
    out.scoredCount++;
    // The lane floor reads the calibrated probability, not the raw score: 0.6 means "more likely than not a strong
    // candidate" (see calibration.ts and docs/eval/calibration-run1.md).
    const probability = calibrateFit(result.fit, spec.roleFamily);
    if (probability < minFit) {
      out.belowMinFit++;
      out.belowMinFitIds.push(c.jobId);
      // Widened runs skip the maybe pass: the widening floor is already a maybe-level bar, and a lane job widening
      // dropped stays dropped. The plain lane scoring drop gets the second look.
      if (!so.widened) maybePool.push(c);
      continue;
    }
    out.scored.push({
      jobId: c.jobId, fit: result.fit, fitMap: result.fitMap, reasons: result.reasons, similarity, title: c.title, companyName: c.companyName,
      confidence: result.confidence, quality: result.components.quality, recency: c.recency ?? null,
      rankScore: rankScore(result.fit, result.confidence, c.recency, opts.now),
    });
  }
  // Outcome learning (outcome-learning.ts): a capped per-user nudge from the user's replies, after the gates and the lane minimum.
  await applyOutcomeLearning(db, profile.userId, out.scored, (jobId) => specs.get(jobId)?.spec.seniority, opts.now);
  // Skip feedback (skip-feedback.ts): a capped per-user penalty from the reasons the user gave for repeated skips, also after them.
  const byId = new Map(passed.map((c) => [c.jobId, c]));
  await applySkipFeedback(db, profile.userId, out.scored, (jobId) => {
    const c = byId.get(jobId);
    return c && { title: c.title, seniority: specs.get(jobId)?.spec.seniority, location: c.location, remote: c.remote };
  }, opts.now);
  // Ghost jobs (ghost.ts): reposted three or more times in 60 days rank a little lower and say so.
  await applyGhostPenalty(db, out.scored);

  // The maybe pass (maybe.ts): the lane floor's dropouts get one second look with the measured softeners. A softened
  // score only ever produces a `maybe` row for the person to review - it never reaches the decision, so the apply gate
  // does not loosen. Widening above already said no for good.
  const maybes: ScoredItem[] = [];
  if (!so.widened) {
    for (const c of maybePool) {
      const { spec, heuristic } = specs.get(c.jobId)!;
      const similarity = c.rankLexically && lp ? lexicalSimilarity(lexicalOverlap({ title: c.title, spec }, lp, skills)) : c.similarity;
      const result = scoreMaybeFit({
        spec, points: profile.points, vectors, similarity, experienceYears: profile.experienceYears,
        laneName: matchingLanes(gateProfile.lanes, c)[0]?.name ?? null, now: opts.now, skills,
        jobTitle: c.title, target, quality: { heuristic, descriptionChars: c.descriptionChars ?? (c.description != null ? c.description.length : null) },
        placeFactor: placeFactor(c.location, c.remote), resumeText: profile.resumeText,
      });
      const probability = calibrateFit(result.fit, spec.roleFamily);
      if (probability < MAYBE_MIN_FIT) continue;
      maybes.push({
        jobId: c.jobId, fit: probability, fitMap: result.fitMap, reasons: maybeReasons(result), similarity,
        title: c.title, companyName: c.companyName, confidence: result.confidence, quality: result.components.quality,
        recency: c.recency ?? null, rankScore: rankScore(result.fit, result.confidence, c.recency, opts.now),
      });
    }
  }
  out.maybes = maybes.sort(byRank).slice(0, MAYBE_LIMIT);
  // The nudges and penalties above move the raw fit; the stored fit is the calibrated probability of the result.
  for (const item of out.scored) {
    item.fit = calibrateFit(item.fit, specs.get(item.jobId)!.spec.roleFamily);
  }
  out.scored.sort(byRank);
  return out;
}

/**
 * Fuses the dense arm with BM25 over the spec text (bm25.ts): the cosine order re-sorted by
 * `HYBRID_DENSE_ALPHA * similarity + (1 - HYBRID_DENSE_ALPHA) * bm25`, both normalised over the window (TM2C2
 * fusion). Jobs without a spec keep their dense order below every described one. Returns the best `keep` rows.
 */
async function fuseDenseWithBm25(
  db: Db, profile: MatchProfile, rows: CandidateJob[], target: MatchTarget, skills: SkillMap, keep: number,
): Promise<CandidateJob[]> {
  if (rows.length === 0) return rows;
  const specs = await loadSpecs(db, rows.map((r) => r.jobId));
  const lp = lexicalProfile(profile.points, skills);
  const docs: string[] = [];
  const docOf = new Map<string, string | null>();
  for (const r of rows) {
    const spec = specs.get(r.jobId)?.spec;
    const doc = spec ? specDocument(r.title, spec) : null;
    docOf.set(r.jobId, doc);
    if (doc) docs.push(doc);
  }
  const stats = corpus(docs);
  const profileQuery = queryText({ roleTitles: target.roleTitles, skills: [...lp.skills], pointTexts: [] });
  const queryTokens = requirementWords(profileQuery);
  const scores = rows.map((r) => {
    const doc = docOf.get(r.jobId);
    if (!doc) return 0;
    return scoreBm25({ docTokens: requirementWords(doc), queryTokens, df: stats.df, corpusSize: stats.corpusSize, avgDocLength: stats.avgDocLength });
  });
  const lexN = normaliseScores(scores);
  const fused = rows.map((r, i) => HYBRID_DENSE_ALPHA * r.similarity + (1 - HYBRID_DENSE_ALPHA) * lexN[i]!);
  return rows
    .map((r, i) => ({ r, fused: fused[i]! }))
    .sort((a, b) => b.fused - a.fused || (a.r.jobId < b.r.jobId ? -1 : 1))
    .slice(0, keep)
    .map((x) => x.r);
}

function newStats(candidates: CandidateJob[]): MatchStats {
  return {
    considered: candidates.length, candidateIds: candidates.map((c) => c.jobId), withoutSpec: 0, lexical: candidates.filter((c) => c.lexical).length, scored: 0,
    gated: [], belowMinFit: 0, saved: 0, maybes: 0, items: [], laneMatches: 0, widened: [], poolUsed: false, temporaryLane: false,
  };
}

/**
 * Detailed fit for one user over some candidate jobs, then upsert into `shortlist`. Rows that are dismissed or applied
 * are left exactly as they are; rows that are still new are refreshed.
 */
async function fitAndSave(db: Db, profile: MatchProfile, candidates: CandidateJob[], opts: MatchOptions): Promise<MatchStats> {
  const limit = opts.limit ?? 20;
  const stats = newStats(candidates);
  const r = await scoreCandidates(db, profile, candidates, opts);
  stats.withoutSpec = r.withoutSpec;
  stats.scored = r.scoredCount;
  stats.gated = r.gated;
  stats.belowMinFit = r.belowMinFit;
  const top = r.scored.slice(0, limit);
  stats.laneMatches = top.length;

  if (opts.explain) await explainTop(db, profile, top, opts.explain.top ?? 3);

  // A job back above the lane floor leaves the maybe queue first, so the save below refreshes it where it is.
  await promoteMaybeRows(db, profile.userId, top.map((i) => i.jobId));
  stats.saved = await saveShortlistRows(db, profile.userId, top);
  stats.maybes = await saveMaybeRows(db, profile.userId, r.maybes);
  stats.items = top.map(({ jobId, fit, fitMap, reasons, similarity, confidence, rankScore }) => ({ jobId, fit, fitMap, reasons, similarity, confidence, rankScore }));
  return stats;
}

// ---- buildShortlist ---------------------------------------------------------------------------------------------------

/**
 * Rebuild one user's shortlist.
 *
 * 1. SQL filter: open, posted within 7 days (`freshJobSql`), company not blocked, fits an enabled lane by title and
 *    location or remote, not already dismissed, applied or in progress. A user with no lane yet gets a temporary one from
 *    their most recent role and their location.
 * 2. Vector rank by cosine distance to the profile embedding on `job_embeddings`, keep `candidates` (200); when fewer than
 *    `limit` of those pass, score the next pages (up to 3) before widening.
 * 3. Detailed fit on those against the user's career points, gates applied, lane `minFit` honoured, best `limit` saved.
 * 4. Fewer than 20 shortlist candidates: widen (see widen.ts): adjacent titles, remote, the role-family pool (never older jobs).
 *    Widened candidates get the same fit and must clear `WIDEN_MIN_FIT`; lane jobs that failed the gates or the lane
 *    minimum are never brought back. Each widened row carries a `widened:<step>` reason. Rows widened by an earlier run
 *    and not chosen now are removed.
 * Order: lane matches first, then widened rows; within each, jobs with a real spec (read by the model from a posting)
 * before the rest, then by `rankScore` (fit x confidence plus a small bonus for fresh postings).
 * 5. Optionally, one small-model "why this fits" line for the top few (`explain`).
 *
 * The planner may serve step 2 from the HNSW index or sort the filtered set exactly; for a user whose lanes narrow the
 * field to a few thousand jobs the second is what happens and the order is exact.
 */
export async function buildShortlist(db: Db, userId: string, opts: BuildShortlistOptions): Promise<MatchStats> {
  const loaded = await loadMatchProfile(db, userId, opts.now, opts.skills);
  let temporary = false;
  let profile = loaded;
  if (loaded.lanes.length === 0) {
    const lane = await loadTemporaryLane(db, userId, opts.now);
    if (lane) { temporary = true; profile = { ...loaded, lanes: [lane] }; }
  }
  if (profile.lanes.length === 0 || (opts.profileEmbedding === null && profile.points.length === 0)) return emptyStats(0);
  const limit = opts.candidates ?? 200;
  const engine = engineJobSql(opts.engineAts);
  // Engine scope: the person's places decide, not title words; closeness to their graph ranks and evidence scores.
  const laneFilter = temporary
    ? inlineLanesFitSql(profile.lanes)
    : sql`EXISTS (SELECT 1 FROM ${lanes} WHERE ${lanes.userId} = ${userId} AND ${lanes.enabled} AND ${engine ? locationFitsSql() : laneFitsSql()})`;
  const fitsUser = and(openAndFreshSql(opts.now), laneFilter, engine, notActedOnSql(userId));

  const vectorPage = async (offset: number, count = limit): Promise<CandidateJob[]> => {
    if (!opts.profileEmbedding) return [];
    const distance = cosineDistance(jobEmbeddings.embedding, opts.profileEmbedding);
    const rows = await db
      .select({
        jobId: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name, distance,
        descriptionChars: descriptionCharsSql(), recency: recencySql(),
      })
      .from(jobs)
      .innerJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
      .innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(fitsUser)
      .orderBy(asc(distance), jobs.id)
      .limit(count)
      .offset(offset);
    return rows.map((r) => ({
      jobId: r.jobId, title: r.title, location: r.location, remote: r.remote, companyName: r.companyName, similarity: 1 - Number(r.distance),
      descriptionChars: r.descriptionChars, recency: r.recency,
    }));
  };
  const maxRows = opts.limit ?? 20;
  const fits = (c: JobLike) => fitsLanesExactly(profile.lanes, c, !!engine);
  // The rank is a convex combination: the dense arm is over-fetched so BM25 (bm25.ts) can pull an exact-skill job
  // back in when its embedding drifted, then the fused order is cut back to the candidate count.
  let nextOffset = 0;
  const fuse = async (rows: CandidateJob[]) => fuseDenseWithBm25(db, profile, rows, matchTargetOf(profile, opts.now), opts.skills ?? DEFAULT_SKILL_MAP, rows.length);
  const denseWindow = await vectorPage(0, Math.min(limit * HYBRID_OVERSAMPLE, HYBRID_MAX_SCAN));
  nextOffset = denseWindow.length;
  // The fused order of the whole window is the candidate stream: slices of `limit` hand out to the fit scoring, and
  // a further dense page is only fetched (and fused onto the end) when the window is truly exhausted.
  let fusedAll = await fuse(denseWindow);
  let cursor = 0;
  let page: CandidateJob[] = [];
  const serveNext = async (): Promise<void> => {
    for (;;) {
      const slice = fusedAll.slice(cursor, cursor + limit);
      if (slice.length > 0) {
        cursor += slice.length;
        page = slice;
        return;
      }
      if (nextOffset <= 0) { page = []; return; }
      const more = await vectorPage(nextOffset);
      nextOffset += more.length;
      if (more.length === 0) { nextOffset = -1; page = []; return; }
      fusedAll = [...fusedAll, ...await fuse(more)];
    }
  };
  await serveNext();
  const candidates: CandidateJob[] = [...page, ...await lexicalCandidates(db, profile, fitsUser, opts, limit)].filter(fits);
  const base = await scoreCandidates(db, profile, candidates, opts);
  // Many lane jobs but most of a full page rejected (a new grad among senior roles): read the next pages before widening.
  const mostlyRejected = (r: ScoreResult, n: number) => r.gated.length + r.belowMinFit >= n / 2;
  let last: ScoreResult = base;
  let lastN = candidates.length;
  for (let pages = 1; base.scored.length < maxRows && page.length === limit && mostlyRejected(last, lastN) && pages < LANE_PAGES; pages++) {
    await serveNext();
    if (page.length === 0) break;
    const fitting = page.filter(fits);
    candidates.push(...fitting);
    const more = await scoreCandidates(db, profile, fitting, opts);
    last = more;
    lastN = fitting.length;
    base.scored = [...base.scored, ...more.scored].sort(byRank);
    base.gated.push(...more.gated);
    base.belowMinFitIds.push(...more.belowMinFitIds);
    base.belowMinFit += more.belowMinFit;
    base.maybes.push(...more.maybes);
    base.withoutSpec += more.withoutSpec;
    base.scoredCount += more.scoredCount;
  }

  const stats = newStats(candidates);
  stats.temporaryLane = temporary;
  stats.withoutSpec = base.withoutSpec;
  stats.scored = base.scoredCount;
  stats.gated = base.gated;
  stats.belowMinFit = base.belowMinFit;
  const items: ScoredItem[] = base.scored.slice(0, maxRows);
  stats.laneMatches = items.length;

  const widenedItems: Array<ScoredItem & { widenedBy: WidenedBy }> = [];
  const target = Math.min(WIDEN_TARGET, maxRows);
  if (opts.widen !== false && items.length < target) {
    // Everything the lanes already produced, gated out or scored below the lane minimum stays out of the widened list.
    const seen = new Set<string>([...items.map((i) => i.jobId), ...base.gated.map((g) => g.jobId), ...base.belowMinFitIds]);
    widenedItems.push(...await widenShortlist(db, userId, profile, opts, {
      seen, have: items.length, target, roleKeys: new Set(items.map((i) => roleKey(i.companyName, i.title))), gated: stats.gated,
    }));
  }
  // Lane matches first, then widened rows, each in rank order (`stats.widened` keeps the ladder order).
  const all: ScoredItem[] = [...items, ...[...widenedItems].sort(byRank)];
  if (opts.explain) await explainTop(db, profile, all, opts.explain.top ?? 3);
  for (const w of widenedItems) w.reasons = [...w.reasons, widenedReason(w.widenedBy)];

  // A job back above the lane floor leaves the maybe queue first, so the save below refreshes it where it stands.
  await promoteMaybeRows(db, userId, items.map((i) => i.jobId));
  stats.saved = await saveShortlistRows(db, userId, all);
  stats.maybes = await saveMaybeRows(db, userId, base.maybes);
  const kept = [...all, ...base.maybes].map((i) => i.jobId);
  await removeStaleWidened(db, userId, all.map((i) => i.jobId));
  await removeStaleRows(db, profile, laneFilter, engine, kept, opts.now);
  stats.widened = widenedItems.map((w) => ({ jobId: w.jobId, by: w.widenedBy }));
  stats.poolUsed = widenedItems.some((w) => w.widenedBy === "role_pool");
  stats.items = all.map((i) => ({
    jobId: i.jobId, fit: i.fit, fitMap: i.fitMap, reasons: i.reasons, similarity: i.similarity,
    widenedBy: (i as { widenedBy?: WidenedBy }).widenedBy ?? null, confidence: i.confidence, rankScore: i.rankScore,
  }));
  return stats;
}

// ---- the widening ladder ----------------------------------------------------------------------------------------------

/** Per step: how many candidate jobs are read and scored. */
const WIDEN_SCAN = 150;
/** Pool jobs requested per step; the pool is cached for an hour, so the size costs one query per hour and key. */
const WIDEN_POOL_SIZE = 300;

const roleKey = (company: string | null, title: string) => `${(company ?? "").toLowerCase().trim()}|${title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;

type WidenState = { seen: Set<string>; have: number; target: number; roleKeys: Set<string>; gated: Array<{ jobId: string; reasons: string[] }> };

/**
 * Walks the ladder until `target` shortlist candidates exist. Each step reads more jobs than the one before it
 * allowed (never ones the user dismissed, applied to or that were already considered), runs the same gates, scores them
 * with the same fit (a job without a spec is read with the heuristic spec), drops those below the widening floor and keeps
 * the best few (well-specified first, then by rank score) that bring the list up to the target.
 * The same company and role posted in several places counts once.
 */
async function widenShortlist(db: Db, userId: string, profile: MatchProfile, opts: BuildShortlistOptions, st: WidenState): Promise<Array<ScoredItem & { widenedBy: WidenedBy }>> {
  const out: Array<ScoredItem & { widenedBy: WidenedBy }> = [];
  const remoteExcluded = await loadRemoteExcluded(db, userId);
  const lastRole = [...profile.points].filter((p) => p.kind === "role").sort((a, b) => (b.endDate ?? "9999").localeCompare(a.endDate ?? "9999") || (b.startDate ?? "").localeCompare(a.startDate ?? ""))[0];
  const plan = wideningPlan(profile.lanes, { remoteExcluded, extraTitles: lastRole ? [lastRole.title] : [] });

  for (const step of plan) {
    const need = st.target - st.have - out.length;
    if (need <= 0) break;
    const candidates = step.pool
      ? await poolCandidates(db, userId, step, opts, st.seen)
      : await laneCandidates(db, userId, step, opts, st.seen);
    if (candidates.length === 0) continue;

    const gateLanes: SimpleLane[] = step.pool ? [{ titles: [], locations: step.pool.metro ? [step.pool.metro] : [], remote: step.pool.remote }] : step.lanes;
    const gateProfile: MatchProfile = { ...profile, lanes: gateLanes.map((l, i) => ({ id: `widen-${i}`, name: profile.lanes[0]?.name ?? "widened", minFit: 0, ...l, enabled: true })) };
    const r = await scoreCandidates(db, profile, candidates, opts, { gateProfile, widened: true, heuristic: true });
    for (const g of r.gated) { st.seen.add(g.jobId); st.gated.push(g); }
    for (const id of r.belowMinFitIds) st.seen.add(id);
    for (const s of r.scored) {
      if (out.length + st.have >= st.target) break;
      const key = roleKey(s.companyName, s.title);
      if (st.roleKeys.has(key)) continue;
      st.roleKeys.add(key);
      st.seen.add(s.jobId);
      out.push({ ...s, widenedBy: step.by });
    }
  }
  return out;
}

/** Jobs that fit the step's lanes within its age limit, newest first, with a similarity where an embedding exists. */
async function laneCandidates(db: Db, userId: string, step: WideningStep, opts: BuildShortlistOptions, seen: ReadonlySet<string>): Promise<CandidateJob[]> {
  const distance = opts.profileEmbedding ? cosineDistance(jobEmbeddings.embedding, opts.profileEmbedding) : sql<null>`null`;
  const rows = await db
    .select({ jobId: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name, description: sql<string>`left(${jobs.descriptionText}, 12000)`, distance, descriptionChars: descriptionCharsSql(), recency: recencySql() })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
    .where(and(
      openAndFreshSql(opts.now), inlineLanesFitSql(step.lanes), notActedOnSql(userId),
      seen.size > 0 ? notInArray(jobs.id, [...seen]) : undefined,
    ))
    .orderBy(desc(sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`), jobs.id)
    .limit(WIDEN_SCAN);
  return rows.map(widenCandidate);
}

/** The role-family pool for the user's main family and metro, minus what was already considered or acted on. */
async function poolCandidates(db: Db, userId: string, step: WideningStep, opts: BuildShortlistOptions, seen: ReadonlySet<string>): Promise<CandidateJob[]> {
  const pool = step.pool!;
  const members = await rolePool(db, { family: pool.family, metro: pool.metro, remote: pool.remote, limit: WIDEN_POOL_SIZE, now: opts.now });
  const ids = members.map((m) => m.jobId).filter((id) => !seen.has(id));
  if (ids.length === 0) return [];
  const distance = opts.profileEmbedding ? cosineDistance(jobEmbeddings.embedding, opts.profileEmbedding) : sql<null>`null`;
  // Same filters as the pool plus the user's own: the pool is shared and cached, so it may hold a job closed or acted on since.
  const rows = await db
    .select({ jobId: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name, description: sql<string>`left(${jobs.descriptionText}, 12000)`, distance, descriptionChars: descriptionCharsSql(), recency: recencySql() })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
    .where(and(inArray(jobs.id, ids.slice(0, WIDEN_POOL_SIZE)), openAndFreshSql(opts.now), notActedOnSql(userId)));
  const order = new Map(ids.map((id, i) => [id, i]));
  return rows.sort((a, b) => (order.get(a.jobId) ?? 0) - (order.get(b.jobId) ?? 0)).slice(0, WIDEN_SCAN).map(widenCandidate);
}

type WidenRow = {
  jobId: string; title: string; location: string | null; remote: boolean; companyName: string | null; description: string; distance: unknown;
  descriptionChars: number | null; recency: Date | null;
};

function widenCandidate(r: WidenRow): CandidateJob {
  const hasVector = r.distance !== null && r.distance !== undefined;
  return {
    jobId: r.jobId, title: r.title, location: r.location, remote: r.remote, companyName: r.companyName, description: r.description,
    descriptionChars: r.descriptionChars, recency: r.recency,
    similarity: hasVector ? 1 - Number(r.distance) : 0, ...(hasVector ? {} : { rankLexically: true }),
  };
}

/**
 * The exact lane check on rows the SQL lane filter let through (that filter is broader on locations, see `locationFitsSql`):
 * some lane fits the job by title and location, or, in the engine scope, by location alone.
 */
function fitsLanesExactly(lanesOfUser: readonly LaneLike[], job: JobLike, engine: boolean): boolean {
  return engine ? lanesOfUser.some((l) => l.enabled !== false && locationFits(l, job)) : matchingLanes(lanesOfUser, job).length > 0;
}

/** Widened rows from an earlier run that this run did not choose again: the lanes may match by now, or the jobs are gone. */
async function removeStaleWidened(db: Db, userId: string, keepJobIds: readonly string[]): Promise<void> {
  await db.delete(shortlist).where(and(
    eq(shortlist.userId, userId),
    eq(shortlist.status, "new"),
    sql`EXISTS (SELECT 1 FROM unnest(${shortlist.reasons}) AS r WHERE r LIKE 'widened:%')`,
    keepJobIds.length > 0 ? notInArray(shortlist.jobId, [...keepJobIds]) : undefined,
  ));
}

/**
 * New rows from earlier runs that this run did not save are checked again against the person's lanes, gates and lane
 * minimum as they are now: an early run (the resume step of onboarding) may have used a temporary lane before lanes or
 * work authorisation existed, and later runs only add rows. A row that fails is removed; a row that still passes stays,
 * even when it fell outside this run's top rows. The lane minimum is checked against the raw fit: an outcome nudge never
 * removes a row. Rows the person acted on, and jobs no longer fresh, are left alone.
 */
async function removeStaleRows(db: Db, profile: MatchProfile, laneFilter: SQL, engine: SQL | undefined, keepJobIds: readonly string[], now: Date): Promise<void> {
  const rows = await db
    .select({
      jobId: shortlist.jobId, fit: shortlist.fit, status: shortlist.status, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name,
      fitsLanes: sql<boolean>`${laneFilter}`,
    })
    .from(shortlist)
    .innerJoin(jobs, eq(jobs.id, shortlist.jobId))
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(and(
      eq(shortlist.userId, profile.userId), inArray(shortlist.status, ["new", "maybe"]), openAndFreshSql(now), engine,
      keepJobIds.length > 0 ? notInArray(shortlist.jobId, [...keepJobIds]) : undefined,
    ));
  if (rows.length === 0) return;
  const specs = await loadSpecs(db, rows.map((r) => r.jobId));
  const stale: string[] = [];
  for (const r of rows) {
    const job = { title: r.title, location: r.location, remote: r.remote };
    const spec = specs.get(r.jobId)?.spec;
    // The same lane minimum the scoring used: of the lanes whose title fits the job, else of all lanes. A maybe row
    // stands at its own bar: below the maybe floor, or behind a gate or skip list, it goes.
    const fitLanes = matchingLanes(profile.lanes, job);
    const minFit = Math.min(...(fitLanes.length > 0 ? fitLanes : profile.lanes).map((l) => l.minFit), 1);
    const skipped = profile.skipCompanies ? isSkippedCompany(profile.skipCompanies, r.companyName) : false;
    const floor = r.status === "maybe" ? Math.min(minFit, MAYBE_MIN_FIT) : minFit;
    if (!r.fitsLanes || !fitsLanesExactly(profile.lanes, job, !!engine) || skipped || r.fit < floor || (spec && !checkGates(spec, profile, job, { now }).ok)) stale.push(r.jobId);
  }
  if (stale.length === 0) return;
  await db.delete(shortlist).where(and(eq(shortlist.userId, profile.userId), inArray(shortlist.status, ["new", "maybe"]), inArray(shortlist.jobId, stale)));
}

/** How many of the newest spec-without-embedding jobs are scored for lexical ranking. */
const LEXICAL_SCAN_LIMIT = 1000;
/** A lexically ranked job needs at least this pseudo-similarity to be a candidate (the same floor matchNewJobs defaults to). */
const LEXICAL_MIN_SIMILARITY = 0.2;

/**
 * Jobs that passed the SQL filter, have a spec but no embedding, ranked by skill overlap with the user's career points.
 * Jobs with an embedding belong to the vector path; a job with neither is not ranked. Jobs that share nothing with the
 * user are left out.
 */
async function lexicalCandidates(db: Db, profile: MatchProfile, fitsUser: ReturnType<typeof and>, opts: MatchOptions, limit: number): Promise<CandidateJob[]> {
  const rows = await db
    .select({ jobId: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name, descriptionChars: descriptionCharsSql(), recency: recencySql() })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .leftJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
    .where(and(isNull(jobEmbeddings.jobId), specExistsSql(), fitsUser))
    .orderBy(desc(sql`coalesce(${jobs.postedAt}, ${jobs.firstSeenAt})`))
    .limit(LEXICAL_SCAN_LIMIT);
  return (await rankLexically(db, profile, rows, opts.skills ?? DEFAULT_SKILL_MAP, LEXICAL_MIN_SIMILARITY)).slice(0, limit);
}

type PairRow = Omit<CandidateJob, "similarity" | "lexical">;

/** Candidates with a skill-overlap similarity, best first. Those with no overlap, or below `minSimilarity`, are dropped. */
async function rankLexically(db: Db, profile: MatchProfile, rows: readonly PairRow[], skills: SkillMap, minSimilarity: number): Promise<CandidateJob[]> {
  if (rows.length === 0) return [];
  const specs = await loadSpecs(db, rows.map((r) => r.jobId));
  const lp = lexicalProfile(profile.points, skills);
  const out: CandidateJob[] = [];
  for (const r of rows) {
    const spec = specs.get(r.jobId)?.spec;
    if (!spec) continue;
    const overlap = lexicalOverlap({ title: r.title, spec }, lp, skills);
    const similarity = lexicalSimilarity(overlap);
    if (overlap > 0 && similarity >= minSimilarity) out.push({ ...r, similarity, lexical: true });
  }
  return out.sort((a, b) => b.similarity - a.similarity);
}

const specExistsSql = () => sql`EXISTS (SELECT 1 FROM ${jobSpecs} WHERE ${jobSpecs.jobId} = ${jobs.id})`;

// ---- matchNewJobs -----------------------------------------------------------------------------------------------------

export type MatchNewJobsOptions = MatchOptions & {
  /**
   * A user is only evaluated for a job when profile and job are at least this similar (cosine similarity of embeddings, or
   * the skill-overlap stand-in for jobs or users without embeddings). Default 0.2.
   */
  minSimilarity?: number;
};

export type MatchNewJobsResult = {
  /** Users with at least one enabled lane that fits at least one of the jobs (and career points to compare). */
  usersEvaluated: number;
  /** User-job pairs whose lanes fit. */
  lanePairs: number;
  /** Pairs that were close enough (in embedding space, or by skill overlap) to get the detailed fit. */
  pairsFitted: number;
  saved: number;
  perUser: Record<string, MatchStats>;
};

/**
 * Match freshly understood jobs to the users they might fit, without touching everyone: SQL pairs each job with the
 * users whose enabled lane fits it (and who have career points), the profile embedding must be close to the job's, and
 * only those pairs get the detailed fit. Work grows with the new jobs and the lanes they fit, not with users x jobs.
 *
 * A job with a spec but no embedding, or a user with no embedded points, is compared by skill overlap instead of
 * embeddings (see lexical.ts), so matching still works while the AI service is unavailable, just less precisely.
 */
export async function matchNewJobs(db: Db, jobIds: readonly string[], opts: MatchNewJobsOptions): Promise<MatchNewJobsResult> {
  const result: MatchNewJobsResult = { usersEvaluated: 0, lanePairs: 0, pairsFitted: 0, saved: 0, perUser: {} };
  if (jobIds.length === 0) return result;

  const pairs = await db
    .selectDistinct({
      userId: lanes.userId, jobId: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, companyName: companies.name,
      descriptionChars: descriptionCharsSql(), recency: recencySql(),
    })
    .from(jobs)
    .leftJoin(jobEmbeddings, eq(jobEmbeddings.jobId, jobs.id))
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .innerJoin(lanes, eq(lanes.enabled, true))
    .where(and(
      inArray(jobs.id, [...jobIds]),
      or(isNotNull(jobEmbeddings.jobId), specExistsSql()),
      openAndFreshSql(opts.now),
      engineJobSql(opts.engineAts) ? and(engineJobSql(opts.engineAts), locationFitsSql()) : laneFitsSql(),
      sql`EXISTS (SELECT 1 FROM ${careerPoints} WHERE ${careerPoints.userId} = ${lanes.userId})`,
      notActedOnSql(lanes.userId),
    ));
  result.lanePairs = pairs.length;

  const byUser = new Map<string, typeof pairs>();
  for (const p of pairs) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p]);

  const minSimilarity = opts.minSimilarity ?? 0.2;
  const skills = opts.skills ?? DEFAULT_SKILL_MAP;
  const engine = !!engineJobSql(opts.engineAts);
  for (const [userId, sqlPairs] of byUser) {
    const vec = await profileEmbedding(db, userId, opts.now);
    const profile = await loadMatchProfile(db, userId, opts.now, opts.skills);
    if (!vec && profile.points.length === 0) continue;
    const userPairs = sqlPairs.filter((p) => fitsLanesExactly(profile.lanes, p, engine));
    result.lanePairs -= sqlPairs.length - userPairs.length;
    if (userPairs.length === 0) continue;
    result.usersEvaluated++;

    // Cosine similarity where both sides have an embedding.
    const similarity = new Map<string, number>();
    if (vec) {
      const distance = cosineDistance(jobEmbeddings.embedding, vec);
      const sims = await db.select({ jobId: jobEmbeddings.jobId, distance }).from(jobEmbeddings)
        .where(inArray(jobEmbeddings.jobId, userPairs.map((p) => p.jobId)));
      for (const s of sims) similarity.set(s.jobId, 1 - Number(s.distance));
    }
    const close: CandidateJob[] = userPairs
      .filter((p) => similarity.has(p.jobId))
      .map((p) => ({
        jobId: p.jobId, title: p.title, location: p.location, remote: p.remote, companyName: p.companyName, similarity: similarity.get(p.jobId)!,
        descriptionChars: p.descriptionChars, recency: p.recency,
      }))
      .filter((c) => c.similarity >= minSimilarity);
    // Everything else is compared by skill overlap.
    close.push(...await rankLexically(db, profile, userPairs.filter((p) => !similarity.has(p.jobId)), skills, minSimilarity));

    result.pairsFitted += close.length;
    if (close.length === 0) { result.perUser[userId] = emptyStats(userPairs.length); continue; }
    const stats = await fitAndSave(db, profile, close, opts);
    result.saved += stats.saved;
    result.perUser[userId] = stats;
  }
  return result;
}

/** Reasons on a maybe row: the fixed why-it-is-here line, then the scorer's own sentences (the softener's honest reading
 * is carried in the fit map's notes on its lift). */
function maybeReasons(result: FitResult): string[] {
  return ["Close to your floor: worth a second look", ...result.reasons].slice(0, 3);
}

function emptyStats(considered: number): MatchStats {
  return { considered, candidateIds: [], withoutSpec: 0, lexical: 0, scored: 0, gated: [], belowMinFit: 0, saved: 0, maybes: 0, items: [], laneMatches: 0, widened: [], poolUsed: false, temporaryLane: false };
}
