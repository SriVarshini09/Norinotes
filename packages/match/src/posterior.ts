/**
 * Beta-binomial posteriors for conversion stats (Layer 3 of the flywheel, PRE-70; docs/outcomes.md, "Posteriors").
 *
 * Pure, deterministic, no model calls: every number here comes from the beta-binomial formulas below and is unit-tested
 * against hand-computed cases. The uncertainty over an interview rate is a Beta distribution; observations are settled
 * applications ("success" = interview or offer among settled ones).
 *
 * **The exact shrinkage formula.** For a bucket with `k` settled applications and `i` of them interviews, and a prior
 * rate `p0` with strength `κ = PRIOR_STRENGTH` (pseudo-applications):
 *
 *     posterior = Beta(κ·p0 + i, κ·(1-p0) + k - i)
 *     mean      = (κ·p0 + i) / (κ + k)
 *     interval  = the 90% credible interval of the posterior (5th and 95th percentiles)
 *
 * **When each term applies.**
 * - `k = 0`: the posterior *is* the prior. `gate: "prior"`, and the number is labelled so no one reads it as a
 *   measurement. Cold-start priors are exactly that: published base rates, never observations.
 * - `k >= 1`: the person's own settled applications are the likelihood, one observation each, and the estimator is
 *   always their own posterior. Pooled and published numbers only ever move the prior `p0`; they are never mixed into
 *   the person's likelihood and never override their posterior. With `κ = 4`, the person's own data holds the majority
 *   of the posterior weight from k = 5 on - the same threshold at which a pooled prior becomes available at all - and
 *   below that the row is labelled `gate: "provisional"`.
 * - Prior selection: the pooled cross-user rate for the bucket **only when the pool has seen k >= 5 settled
 *   applications** (`POOLED_MIN`), else the cold-start published rate. A pooled prior is itself a shrunken mean
 *   (the same formula with the pool's own k and i), so one odd user cannot drag it.
 * - **The confident gate.** A bucket is `gate: "measured"` when k >= 1 and the 90% interval is at most
 *   `CONFIDENT_WIDTH` (0.10) wide, i.e. each side of the mean is within 0.05. Anything else is provisional. Downstream
 *   consumers (a future learning step) act on measured buckets only.
 */

/** Published base rates for cold start, cited in docs/outcomes.md: 4.7% (Kroft, Lange & Notowidigdo, QJE 2013 - the
 * callback rate of an average applicant) to 8.0% (Huntr's Q3 2026 tracker: the best interview rate per application
 * measured across auto-apply users, at 11-20 applications). The prior is their midpoint. */
export const COLD_START_RANGE = [0.047, 0.08] as const;
/** Prior rate p0 = (0.047 + 0.08) / 2. A cold-start prior, never a measurement. */
export const COLD_START_RATE = (COLD_START_RANGE[0] + COLD_START_RANGE[1]) / 2;
/** Prior strength κ: the prior weighs as much as four settled applications. */
export const PRIOR_STRENGTH = 4;
/** A pooled cross-user prior may be used only when the pool has seen this many settled applications. */
export const POOLED_MIN = 5;
/** 90% credible interval: the 5th and 95th percentiles. */
export const CREDIBLE_LEVEL = 0.9;
/** A bucket is "measured" (trustworthy enough to act on) when its 90% interval is at most this wide. */
export const CONFIDENT_WIDTH = 0.1;

/** log Γ(z), Lanczos' g=7, n=9 approximation (Numerical Recipes 6.1). Accurate to about 1e-13 over positive reals. */
export function logGamma(z: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = c[0]!;
  for (let i = 1; i < 9; i++) x += c[i]! / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** The regularized incomplete beta function I_x(a, b) = B(x; a, b) / B(a, b), via the Lentz continued fraction
 * (Numerical Recipes 6.4, with the standard symmetry swap for fast convergence). `a`, `b` > 0, `x` in [0, 1]. */
export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const swap = x >= (a + 1) / (a + b + 2);
  const [aa, bb, xx] = swap ? [b, a, 1 - x] : [a, b, x];
  const lbeta = logGamma(aa + bb) - logGamma(aa) - logGamma(bb) + aa * Math.log(xx) + bb * Math.log(1 - xx);
  const front = Math.exp(lbeta) / aa;
  const tiny = 1e-30;
  let c = 1, d = 1 - (aa + bb) * xx / (aa + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let num = m * (bb - m) * xx / ((aa + m2 - 1) * (aa + m2));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    num = -(aa + m) * (aa + bb + m) * xx / ((aa + m2) * (aa + m2 + 1));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  const value = front * h;
  return swap ? 1 - value : value;
}

/** The p-th quantile (0 < p < 1) of Beta(a, b), by bisection on the CDF. 60 halvings give machine precision. */
export function betaQuantile(p: number, a: number, b: number): number {
  if (!(p > 0 && p < 1)) throw new Error(`quantile p must be in (0, 1), got ${p}`);
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export type Prior = { rate: number; kind: "cold-start" | "pooled" };
export type Gate = "prior" | "provisional" | "measured";

export type Posterior = {
  /** Settled applications behind the estimate. */
  k: number;
  /** Interviews (or offers) among the settled ones. */
  interviews: number;
  /** Where the shrinkage target came from. */
  prior: Prior["kind"];
  /** The posterior mean (the shrinkage formula above). At k = 0 this is exactly p0. */
  mean: number;
  /** The 90% credible interval. */
  interval: [number, number];
  gate: Gate;
};

export type PooledBucket = { k: number; interviews: number } | null;

/**
 * The posterior for one bucket. `pooled` is the cross-user count for the same bucket (settled applications and
 * interviews); it may set the prior only at `k >= POOLED_MIN`, else the cold-start rate applies.
 */
export function posteriorFor(k: number, interviews: number, pooled: PooledBucket = null): Posterior {
  const usePooled = pooled != null && pooled.k >= POOLED_MIN;
  const p0 = usePooled
    ? (PRIOR_STRENGTH * COLD_START_RATE + pooled!.interviews) / (PRIOR_STRENGTH + pooled!.k)
    : COLD_START_RATE;
  const kind: Prior["kind"] = usePooled ? "pooled" : "cold-start";
  const alpha = PRIOR_STRENGTH * p0 + interviews;
  const beta = PRIOR_STRENGTH * (1 - p0) + k - interviews;
  const mean = alpha / (alpha + beta);
  if (k === 0) return { k, interviews, prior: kind, mean, interval: [mean, mean], gate: "prior" };
  const lo = betaQuantile((1 - CREDIBLE_LEVEL) / 2, alpha, beta);
  const hi = betaQuantile(1 - (1 - CREDIBLE_LEVEL) / 2, alpha, beta);
  const gate: Gate = hi - lo <= CONFIDENT_WIDTH ? "measured" : "provisional";
  return { k, interviews, prior: kind, mean, interval: [lo, hi], gate };
}

/** A whole number, percent, rounded to one decimal - how the dashboard will show a rate. Only for docs/tests. */
export function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}
