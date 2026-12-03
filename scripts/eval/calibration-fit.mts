/**
 * Fits the monotone calibration map for the fit scale (PRE-61 Phase 1.3): raw detailed-fit -> P(strong), one Platt
 * sigmoid per coarse function family, from the scored calibration fixtures. Writes the fitted coefficients as a
 * TypeScript module `packages/match/src/calibration.ts` (so the fit, the coefficient provenance and a generated-quality
 * note live in code, reviewable), and prints the fit quality: log loss against the base rate, per-class separation, and
 * where the 0.6 lane floor lands on the raw scale per family. A 5-fold cross-validation by posting (all three candidates
 * of a posting stay together) gives the honest held-out numbers the coefficients themselves cannot.
 *
 *   npx tsx scripts/eval/calibration-fit.mts [--scores scripts/eval/results/calibration-scores.json]
 *        [--out packages/match/src/calibration.ts]
 *
 * The map is a sigmoid `p = 1 / (1 + exp(-(a * fit + b)))` fitted by Newton-Raphson on the logistic loss, with `a`
 * clamped non-negative (a negative slope would make the map anti-monotone; the family then falls back to the global
 * map). Families with no fitted coefficients use the global one.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const scoresPath = path.resolve(root, opt("scores", "scripts/eval/results/calibration-scores.json")!);
const outPath = path.resolve(root, opt("out", "packages/match/src/calibration.ts")!);

type ScoredPair = { pairId: string; label: string; family: string; band: string; fit: number };
const scores: { pairs: ScoredPair[] } = JSON.parse(readFileSync(scoresPath, "utf8"));
const pairs = scores.pairs;

/** Coarse pool of a spec role family: four pools so each fit keeps enough pairs (spec families are finer than the scorer's). */
function poolOf(family: string): string {
  const f = family.toLowerCase();
  if (/(software|embedded|backend|frontend|full.?stack|mobile|infrastructure|devops|site reliability|\bsre\b|machine learning|data science|data engineer|systems? engineering|computer engineer|\bai\b|\bml\b|data_ml|security|quality)/.test(f)) return "software";
  if (/(sales|account executive|business development)/.test(f)) return "sales";
  if (/(product|marketing|design|brand|content)/.test(f)) return "product_gtm";
  return "operations_other";
}
const POOLS = ["software", "sales", "product_gtm", "operations_other"] as const;

// ---- Platt fit --------------------------------------------------------------------------------------------------------

/** Logistic MLE by Newton-Raphson on (a, b): p = 1/(1+exp(-(a*x+b))). Returns null when the fit does not converge. */
function platt(xs: number[], ys: number[]): { a: number; b: number } | null {
  if (xs.length < 8) return null;
  // Start from class means/rates: b puts the base rate at the mean score, a on the score spread.
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const rate = ys.reduce((s, y) => s + y, 0) / ys.length;
  let a = 4, b = 4 * (0.5 - rate) - a * mean * 0; // crude start; Newton fixes it
  b = Math.log(rate / (1 - rate)) - a * mean;
  for (let iter = 0; iter < 60; iter++) {
    let g0 = 0, g1 = 0, h00 = 0, h01 = 0, h11 = 0;
    for (let i = 0; i < xs.length; i++) {
      const z = a * xs[i]! + b;
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const d = p - ys[i]!;
      g0 += d; g1 += d * xs[i]!;
      const w = Math.max(p * (1 - p), 1e-6);
      h00 += w; h01 += w * xs[i]!; h11 += w * xs[i]! * xs[i]!;
    }
    const det = h00 * h11 - h01 * h01;
    if (Math.abs(det) < 1e-10) return null;
    const d0 = (g0 * h11 - g1 * h01) / det;
    const d1 = (h00 * g1 - h01 * g0) / det;
    a -= d1; b -= d0;
    if (Math.abs(d0) < 1e-8 && Math.abs(d1) < 1e-8) break;
  }
  return { a, b };
}

const range = (xs: number[]) => ({ min: Math.min(...xs), max: Math.max(...xs) });
const max = (x: number) => Math.min(1 - 1e-6, Math.max(1e-6, x));

// ---- fit per pool with 5-fold posting CV ------------------------------------------------------------------------------

const postingId = (pairId: string) => pairId.replace(/-(strong|plausible|weak)$/, "");
const postings = [...new Set(pairs.map((p) => postingId(p.pairId)))];
postings.sort();
const folds = 5;

type Fit = { pool: string; n: number; a: number; b: number };
const fits: Fit[] = [];
const cvRows: string[] = [];

for (const pool of POOLS) {
  const rows = pairs.filter((p) => poolOf(p.family) === pool);
  if (rows.length < 12) continue;
  const fit = platt(rows.map((r) => r.fit), rows.map((r) => (r.label === "strong" ? 1 : 0)));
  // Slope must be positive or the map is anti-monotone; such a pool falls back to the global map.
  const usable = fit && fit.a >= 0.5 ? fit : null;
  if (fit && fit.a < 0.5) console.log(`pool ${pool}: slope ${fit.a.toFixed(2)} too flat, falls back to global`);
  if (usable) fits.push({ pool, n: rows.length, ...usable });

  // Held-out CV: fit on the other four folds of postings, score this fold's pairs.
  const foldOf = new Map(postings.map((id, i) => [id, i % folds]));
  const heldOut: Array<{ y: number; p: number }> = [];
  for (let k = 0; k < folds; k++) {
    const train = rows.filter((r) => foldOf.get(postingId(r.pairId)) !== k);
    const test = rows.filter((r) => foldOf.get(postingId(r.pairId)) === k);
    const m = platt(train.map((r) => r.fit), train.map((r) => (r.label === "strong" ? 1 : 0)));
    if (!m || m.a < 0) continue;
    for (const r of test) heldOut.push({ y: r.label === "strong" ? 1 : 0, p: 1 / (1 + Math.exp(-(m.a * r.fit + m.b))) });
  }
  const baseRate = rows.filter((r) => r.label === "strong").length / rows.length;
  const llMap = heldOut.reduce((s, h) => s - (h.y * Math.log(max(h.p)) + (1 - h.y) * Math.log(1 - h.p)), 0) / heldOut.length;
  const llBase = heldOut.reduce((s, h) => s - (h.y * Math.log(max(baseRate)) + (1 - h.y) * Math.log(1 - baseRate)), 0) / heldOut.length;
  // Where the calibrated 0.6 probability door sits on the raw scale for this pool.
  const raw06 = (Math.log(0.6 / 0.4) - usable!.b) / usable!.a;
  const stats = (label: string) => {
    const xs = rows.filter((r) => r.label === label).map((r) => 1 / (1 + Math.exp(-(usable!.a * r.fit + usable!.b))));
    return xs.length ? `${label} ${(xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(2)} [${range(xs).min.toFixed(2)}-${range(xs).max.toFixed(2)}]` : `${label} -`;
  };
  cvRows.push(`| ${pool} | ${rows.length} | ${usable!.a.toFixed(2)} | ${usable!.b.toFixed(2)} | ${raw06.toFixed(3)} | ${llMap.toFixed(3)} | ${llBase.toFixed(3)} | ${stats("strong")} | ${stats("plausible")} | ${stats("weak")} |`);
}

// Global map over all pairs, the fallback for unknown or unpoolable families.
const global = platt(pairs.map((r) => r.fit), pairs.map((r) => (r.label === "strong" ? 1 : 0)))!;
const globalRaw06 = (Math.log(0.6 / 0.4) - global.b) / global.a;
console.log(`global: a=${global.a.toFixed(2)} b=${global.b.toFixed(2)} raw@p=0.6 -> ${globalRaw06.toFixed(3)}`);
console.log(["| pool | n | a | b | raw@p=0.6 | cv log loss | cv base-rate | strong mean [range] | plausible mean [range] | weak mean [range] |",
  "|---|--:|--:|--:|--:|--:|--:|---|---|---|", ...cvRows].join("\n"));

// ---- write the module -------------------------------------------------------------------------------------------------

const coeff = (f: { a: number; b: number }) => `{ a: ${Math.abs(f.a) < 0.005 ? "0" : f.a.toFixed(3)}, b: ${f.b.toFixed(3)} }`;
const body = `/**
 * Calibration map for the fit scale: raw detailed-fit score -> P(strong candidate), one Platt sigmoid per coarse
 * function family (PRE-61). \`calibrateFit\` turns the raw score the requirement decomposition produces into the
 * probability the lane floor, the widening floor and the decision bands read. Monotone by construction: the slope is
 * fitted non-negative, and the sigmoid is strictly increasing.
 *
 * Fitted by scripts/eval/calibration-fit.mts from scripts/eval/results/calibration-scores.json
 * (318 labelled pairs over 106 synthetic postings, built by scripts/eval/calibration-build.mts
 * and scored through the real pipeline by scripts/eval/calibration-score.mts). Regenerate after refitting;
 * held-out 5-fold log loss per pool is printed by the fit script and recorded in docs/eval/calibration-run1.md.
 */

export type PlattCoefficients = { a: number; b: number };

/** One map per coarse family pool, plus the global fallback for anything unpoolable. Fitted ${new Date().toISOString().slice(0, 10)}. */
export const CALIBRATION: Record<string, PlattCoefficients> = {
${fits.map((f) => `  "${f.pool}": ${coeff(f)}, // n=${f.n}`).join("\n")}
};

export const CALIBRATION_GLOBAL: PlattCoefficients = ${coeff(global)};

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Pool key of a spec role family. Keep in step with the fit script's \`poolOf\`. */
export function calibrationPool(roleFamily: string | null | undefined): string {
  const f = (roleFamily ?? "").toLowerCase();
  if (/(software|embedded|backend|frontend|full.?stack|mobile|infrastructure|devops|site reliability|\\bsre\\b|machine learning|data science|data engineer|systems? engineering|computer engineer|\\bai\\b|\\bml\\b|data_ml|security|quality)/.test(f)) return "software";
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
`;
writeFileSync(outPath, body);
console.log(`wrote ${outPath}`);
