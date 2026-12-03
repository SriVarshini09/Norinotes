/**
 * The production scorer behind the fit-tuned render loop: it scores a rendered resume with `scoreFit` exactly as the
 * shortlist scores the profile - same spec, same similarity input, same target - so the loop's measurements read the
 * same scale the lane floor reads. Its embeddings: the requirement vectors cached across applications, and the render's
 * own lines re-embedded with the same text pipeline the profile's points use, so a rendered line is measured as the
 * text it is, not as the longer source point it came from.
 *
 * It is wired here, in the worker, because the worker is where tailor and match meet: @norinote/tailor stays free of a
 * match dependency, and the benchmark harness composes the same pieces its own way.
 */
import { desc, eq, type Db } from "@norinote/db";
import { jobEmbeddings, jobSpecs, jobs } from "@norinote/db";
import { AiUnavailableError, embed } from "@norinote/ai";
import { embeddingText, profileEmbedding } from "@norinote/graph";
import {
  DEFAULT_SKILL_MAP, buildRequirements, loadMatchProfile, matchTargetOf, placeFactor, requirementTexts, scoreFit,
  type SkillMap, type StoredJobSpec,
} from "@norinote/match";
import { renderEvidencePoints, type RenderScore, type RenderScorer } from "@norinote/tailor";

/** The fit-tuned render loop's settings and scorer factory, as the preparer and the on-demand tailoring read them. */
export type RenderLoopDeps = {
  /** The calibrated fit the loop tailors toward (an aim, never a gate). */
  target: number;
  /** Measured rounds, first included. Default 2. */
  maxRounds?: number;
  /** Model calls tailoring may spend per application; 0 = deterministic-only tailoring. */
  maxModelCalls?: number;
  /** Builds the production scorer for one user x job pair (renderFitScorer); null when that pair has nothing to score with. */
  scorerFor?: (userId: string, jobId: string) => Promise<RenderScorer | null>;
};

/** Requirement vectors cached across applications: one spec's texts, once. */
const requirementVecs = new Map<string, number[]>();
const REQUIREMENT_VEC_MAX = 20_000;

async function requirementVectors(spec: StoredJobSpec, skills: SkillMap): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  const missing: string[] = [];
  for (const t of requirementTexts(buildRequirements(spec, skills))) {
    const hit = requirementVecs.get(t);
    if (hit) out.set(t, hit);
    else missing.push(t);
  }
  if (missing.length === 0) return out;
  try {
    const vectors = await embed(missing);
    vectors.forEach((v, i) => {
      const text = missing[i]!;
      if (requirementVecs.size >= REQUIREMENT_VEC_MAX) requirementVecs.clear();
      requirementVecs.set(text, v);
      out.set(text, v);
    });
  } catch (e) {
    // No key or over budget: requirements score on skill relation and words alone (scoreFit handles that).
    if (!(e instanceof AiUnavailableError)) throw e;
  }
  return out;
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

export type RenderFitScorerArgs = { now: Date };

/**
 * Builds the scorer for one user x job pair. Null when there is nothing to score with (no spec, no career points): the
 * tailor then runs the plain selection as before.
 */
export async function renderFitScorer(db: Db, userId: string, jobId: string, args: RenderFitScorerArgs): Promise<RenderScorer | null> {
  const [specRow] = await db.select({ spec: jobSpecs.spec }).from(jobSpecs).where(eq(jobSpecs.jobId, jobId)).orderBy(desc(jobSpecs.version)).limit(1);
  const spec = (specRow?.spec ?? null) as StoredJobSpec | null;
  if (!spec) return null;
  const [job] = await db.select({ title: jobs.title, location: jobs.location, remote: jobs.remote, descriptionText: jobs.descriptionText }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) return null;
  const profile = await loadMatchProfile(db, userId, args.now);
  if (profile.points.length === 0) return null;

  const skills = DEFAULT_SKILL_MAP;
  const target = matchTargetOf({ lanes: profile.lanes.map((l) => ({ titles: l.titles, locations: l.locations, remote: l.remote })), points: profile.points }, args.now);
  const vectors = await requirementVectors(spec, skills);
  const [jobVec] = await db.select({ embedding: jobEmbeddings.embedding }).from(jobEmbeddings).where(eq(jobEmbeddings.jobId, jobId)).limit(1);
  const profileVec = await profileEmbedding(db, userId, args.now);
  const similarity = profileVec && jobVec?.embedding ? cosine(profileVec, jobVec.embedding) : null;
  const pointById = new Map(profile.points.map((p) => [p.id, p]));

  return async (render, resumeText): Promise<RenderScore> => {
    const points = renderEvidencePoints(render, [...pointById.values()]);
    // Re-embed what the resume actually prints (with the same text pipeline the profile uses); when the AI service is
    // unavailable the round scores on skill relation and words alone, exactly as matching does without a key.
    const useVectors = vectors.size > 0 ? vectors : undefined;
    let pointVectors: Map<string, number[]> | undefined;
    try {
      const texts = points.map((p) => embeddingText({ title: p.title, org: p.org, text: p.text, skills: p.skills }));
      const batch: Array<{ id: string; text: string }> = points.map((p, i) => ({ id: p.id, text: texts[i]! }));
      const vecs = await embed(batch.map((b) => b.text));
      pointVectors = new Map(batch.map((b, i) => [b.id, vecs[i]!]));
    } catch (e) {
      if (!(e instanceof AiUnavailableError)) throw e;
      pointVectors = undefined;
    }
    for (const p of points) p.embedding = pointVectors?.get(p.id) ?? null;
    const result = scoreFit({
      spec,
      points,
      vectors: useVectors,
      similarity,
      experienceYears: profile.experienceYears,
      laneName: profile.lanes[0]?.name ?? null,
      jobTitle: job.title,
      target,
      quality: { heuristic: false, descriptionChars: job.descriptionText == null ? null : job.descriptionText.length },
      placeFactor: placeFactor(job.location, job.remote),
      resumeText,
      now: args.now,
      skills,
    });
    return { fit: result.fit, calibrated: result.calibrated };
  };
}

/** One scorer per user x job, built on demand; the loop's settings come straight from the worker config. */
export function renderLoopDeps(
  db: Db,
  config: { renderLoopTarget: number; renderLoopRounds: number; renderLoopMaxModelCalls: number },
  now: () => Date = () => new Date(),
): RenderLoopDeps {
  return {
    target: config.renderLoopTarget,
    maxRounds: config.renderLoopRounds,
    maxModelCalls: config.renderLoopMaxModelCalls,
    scorerFor: (userId: string, jobId: string) => renderFitScorer(db, userId, jobId, { now: now() }),
  };
}
