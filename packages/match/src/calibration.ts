/**
 * Calibration map for the fit scale: raw detailed-fit score -> P(strong candidate), one Platt sigmoid per coarse
 * function family (PRE-61). `calibrateFit` turns the raw score the requirement decomposition produces into the
 * probability the lane floor, the widening floor and the decision bands read. Monotone by construction: the slope is
 * fitted non-negative, and the sigmoid is strictly increasing.
 *
 * Fitted by scripts/eval/calibration-fit.mts from scripts/eval/results/calibration-scores.json
 * (318 labelled pairs over 106 synthetic postings, built by scripts/eval/calibration-build.mts
 * and scored through the real pipeline by scripts/eval/calibration-score.mts). Regenerate after refitting;
 * held-out 5-fold log loss per pool is printed by the fit script and recorded in docs/eval/calibration-run1.md.
 */

export type PlattCoefficients = { a: number; b: number };

/** One map per coarse family pool, plus the global fallback for anything unpoolable. Fitted 2026-12-03. */
export const CALIBRATION: Record<string, PlattCoefficients> = {
  "software": { a: 6.341, b: -3.686 }, // n=159
  "sales": { a: 10.906, b: -7.421 }, // n=60
  "product_gtm": { a: 7.021, b: -4.836 }, // n=96
};

export const CALIBRATION_GLOBAL: PlattCoefficients = { a: 6.513, b: -4.142 };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Pool key of a spec role family. Keep in step with the fit script's `poolOf`. */
export function calibrationPool(roleFamily: string | null | undefined): string {
  const f = (roleFamily ?? "").toLowerCase();
  if (/(software|embedded|backend|frontend|full.?stack|mobile|infrastructure|devops|site reliability|\bsre\b|machine learning|data science|data engineer|systems? engineering|computer engineer|\bai\b|\bml\b|data_ml|security|quality)/.test(f)) return "software";
  if (/(sales|account executive|business development)/.test(f)) return "sales";
  if (/(product|marketing|design|brand|content)/.test(f)) return "product_gtm";
  return "operations_other";
}

/** Calibrated probability that a raw fit score belongs to a strong candidate, for the job's function family. */
export function calibrateFit(fit: number, roleFamily: string | null | undefined): number {
  const pool = calibrationPool(roleFamily);
  const c = CALIBRATION[pool] ?? CALIBRATION_GLOBAL;
  return clamp01(1 / (1 + Math.exp(-(c.a * clamp01(fit) + c.b))));
}
