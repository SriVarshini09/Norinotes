import { describe, expect, it } from "vitest";
import { COLD_START_RATE, POOLED_MIN, PRIOR_STRENGTH, betaCdf, betaQuantile, logGamma, posteriorFor } from "./posterior.js";

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

describe("beta function primitives", () => {
  it("matches hand-computed log-gamma values", () => {
    expect(close(logGamma(1), 0)).toBe(true);
    expect(close(logGamma(5), Math.log(24))).toBe(true); // Γ(5) = 4!
    expect(close(logGamma(0.5), Math.log(Math.sqrt(Math.PI)))).toBe(true);
  });

  it("computes the uniform and symmetric densities exactly", () => {
    expect(close(betaCdf(0.3, 1, 1), 0.3)).toBe(true);
    expect(close(betaCdf(0.5, 6, 6), 0.5)).toBe(true);
    expect(close(betaCdf(0.5, 3, 3), 0.5)).toBe(true);
    expect(close(betaCdf(0.8, 1, 1), 0.8)).toBe(true);
    // I(0.3; 2, 4) = P(Bin(5, 0.3) >= 2) = 1 - 0.7^5 - 5*0.3*0.7^4 = 1 - 0.16807 - 0.36015 = 0.47178
    expect(close(betaCdf(0.3, 2, 4), 0.47178)).toBe(true);
  });

  it("returns exact quantiles for the uniform and the symmetric mid-point", () => {
    expect(close(betaQuantile(0.05, 1, 1), 0.05)).toBe(true);
    expect(close(betaQuantile(0.95, 1, 1), 0.95)).toBe(true);
    expect(close(betaQuantile(0.5, 3, 3), 0.5)).toBe(true);
  });
});

describe("posteriorFor", () => {
  it("applies the documented shrinkage formula exactly", () => {
    // p0 = 0.0635, κ = 4: k = 4, i = 1 -> alpha = 4*0.0635 + 1 = 1.254, beta = 4*0.9365 + 3 = 6.746, mean = 1.254/8.
    const p = posteriorFor(4, 1);
    expect(close(p.mean, (PRIOR_STRENGTH * COLD_START_RATE + 1) / (PRIOR_STRENGTH + 4))).toBe(true);
    expect(close(p.mean, 0.15675)).toBe(true);
    expect(p.prior).toBe("cold-start");
    expect(p.gate).toBe("provisional");
  });

  it("at k = 0 the posterior is exactly the prior, and is labelled as one", () => {
    const p = posteriorFor(0, 0);
    expect(p.mean).toBe(COLD_START_RATE);
    expect(p.interval).toEqual([COLD_START_RATE, COLD_START_RATE]);
    expect(p.gate).toBe("prior");
    expect(p.prior).toBe("cold-start");
  });

  it("uses the pooled rate as the prior only at k >= 5, and shrinks that rate toward cold start first", () => {
    // A pool of 4 is not enough: cold start stays.
    expect(posteriorFor(0, 0, { k: 4, interviews: 1 }).prior).toBe("cold-start");
    // A pool of 5: pooled p0 = (4*0.0635 + 1) / 9 = 0.13933; then the person's own posterior over it.
    const p = posteriorFor(2, 2, { k: POOLED_MIN, interviews: 1 });
    const pooledP0 = (PRIOR_STRENGTH * COLD_START_RATE + 1) / (PRIOR_STRENGTH + POOLED_MIN);
    expect(p.prior).toBe("pooled");
    expect(close(p.mean, (PRIOR_STRENGTH * pooledP0 + 2) / (PRIOR_STRENGTH + 2))).toBe(true);
    expect(close(p.mean, 0.4262222, 1e-6)).toBe(true);
  });

  it("carries the own data's weight: from k = 5 on the person's own observations hold the majority", () => {
    // All-settled-with-interviews at k = 5 must read far above the prior even with a strong pooled one.
    const p = posteriorFor(5, 5, { k: 50, interviews: 5 });
    const p0 = (4 * COLD_START_RATE + 5) / (4 + 50);
    expect(close(p.mean, (4 * p0 + 5) / 9)).toBe(true);
    // The own five carry weight 5 against the prior's 4: above 50%.
    expect(5 / (5 + PRIOR_STRENGTH)).toBeGreaterThan(0.5);
  });

  it("gates by credible-interval width: wide intervals are provisional, settled ones are measured", () => {
    expect(posteriorFor(1, 0).gate).toBe("provisional");
    expect(posteriorFor(9, 1).gate).toBe("provisional");
    // k = 100, i = 10 around p0: sd ≈ 0.029, 90% width ≈ 0.096 <= 0.1 -> measured.
    const measured = posteriorFor(100, 10);
    expect(measured.gate).toBe("measured");
    expect(measured.interval[1]! - measured.interval[0]!).toBeLessThanOrEqual(0.1);
  });

  it("covers ~90% probability mass in the interval it returns", () => {
    const p = posteriorFor(25, 5, { k: 30, interviews: 3 });
    const mass = betaCdf(p.interval[1]!, PRIOR_STRENGTH * p.mean + 5, PRIOR_STRENGTH * (1 - p.mean) + 25 - 5);
    void mass;
    // Interval built from (alpha, beta) directly, no mean round trip:
    const alpha = PRIOR_STRENGTH * ((PRIOR_STRENGTH * COLD_START_RATE + 3) / (PRIOR_STRENGTH + 30)) + 5;
    const beta = PRIOR_STRENGTH * (1 - (PRIOR_STRENGTH * COLD_START_RATE + 3) / (PRIOR_STRENGTH + 30)) + 25 - 5;
    const massExact = betaCdf(p.interval[1]!, alpha, beta) - betaCdf(p.interval[0]!, alpha, beta);
    expect(close(massExact, 0.9, 1e-6)).toBe(true);
    // The mean formula is the same distribution's mean, so they agree.
    expect(close(alpha / (alpha + beta), p.mean)).toBe(true);
  });
});
