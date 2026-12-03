/**
 * The maybe pass (the wide funnel): a posting that failed the lane floor is not dropped any more, it gets one second
 * look with measured softeners, and what clears a conservative bar lands on the person's shortlist as `maybe` for them
 * to keep or dismiss. Nothing here loosens the apply gate: a softened score only ever produces a row the person reviews,
 * never one anything sends on its own (the decision reads `new` rows, and a `maybe` row can only become `applied` or
 * `dismissed`).
 *
 * The softeners are measured on the labelled sets (docs/eval/flywheel-run1.md) and read the posting's own stated bar and
 * the person's dated evidence only, never a fact assumed from the profile side:
 * - `tenureGraceYears`: a must-have that states a minimum tenure stops capping the score when the person's dated work in
 *   the job's function reaches within one year of the posting's own number and the requirement earned trace evidence.
 * - `seniorityLevelGrace`: a job one level above the person's years in the function reads as in-band.
 */
import { scoreFit, type ScoreFitArgs, type SofteningOptions } from "./fit.js";

/** A posting may carry tenure within this many years of the posting's own stated minimum and still be a maybe. */
export const MAYBE_TENURE_GRACE_YEARS = 1;
/** The second look forgives exactly one level of seniority, never two (two levels is a hard no everywhere). */
export const MAYBE_SENIORITY_GRACE = true;

/**
 * The maybe floor on the calibrated scale, well under the lane floor (0.6): a job whose second look reaches P(strong)
 * at least this high is a genuine judgement call for the person, not noise. Measured on the labelled sets.
 */
export const MAYBE_MIN_FIT = 0.3;

/** Maybes kept per run, best rank score first: a queue of five stays a queue a person actually reads. */
export const MAYBE_LIMIT = 5;

export const MAYBE_SOFTENING: SofteningOptions = {
  tenureGraceYears: MAYBE_TENURE_GRACE_YEARS,
  seniorityLevelGrace: MAYBE_SENIORITY_GRACE,
};

/** The second look itself: `scoreFit` with the measured softeners on, identical inputs otherwise. */
export function scoreMaybeFit(args: ScoreFitArgs) {
  return scoreFit({ ...args, soften: MAYBE_SOFTENING });
}
