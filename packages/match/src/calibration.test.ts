import { describe, expect, it } from "vitest";
import { CALIBRATION, CALIBRATION_GLOBAL, calibrateFit, calibrationPool } from "./calibration.js";

/**
 * The calibration map: raw detailed-fit -> P(strong). Monotone, deterministic, per function family with a global
 * fallback, and calibrated enough that the labelled classes separate (docs/eval/calibration-run1.md).
 */

describe("the calibration map", () => {
  it("is strictly increasing in the raw fit for every family", () => {
    for (const family of ["backend engineering", "sales", "product management", "graphic design", null, "unknown family"]) {
      let prev = calibrateFit(0, family);
      for (let x = 0.02; x <= 1.0001; x += 0.02) {
        const next = calibrateFit(x, family);
        expect(next).toBeGreaterThan(prev);
        prev = next;
      }
    }
  });

  it("returns the same probability for the same input, inside 0 and 1", () => {
    for (const family of ["backend engineering", null]) for (const x of [0, 0.2, 0.55, 0.8, 1, 1.4, -0.2]) {
      expect(calibrateFit(x, family)).toBe(calibrateFit(x, family));
      expect(calibrateFit(x, family)).toBeGreaterThanOrEqual(0);
      expect(calibrateFit(x, family)).toBeLessThanOrEqual(1);
    }
  });

  it("sends a clearly unqualified score low and a clearly strong score high", () => {
    expect(calibrateFit(0.05, "backend engineering")).toBeLessThan(0.2);
    expect(calibrateFit(0.9, "backend engineering")).toBeGreaterThan(0.75);
    expect(calibrateFit(0.05, null)).toBeLessThan(0.2);
    expect(calibrateFit(0.9, null)).toBeGreaterThan(0.75);
  });

  it("splits the labelled classes around the floor: mid raw scores are not assured strong", () => {
    // A raw score at the old 0.6 lane floor is at best a coin flip on being a strong candidate: that is the measured
    // result of docs/eval/calibration-run1.md, and the point of the map.
    const p = calibrateFit(0.6, "backend engineering");
    expect(p).toBeGreaterThan(0.3);
    expect(p).toBeLessThan(0.7);
    expect(calibrateFit(0.45, "backend engineering")).toBeLessThan(p);
  });

  it("uses the family map when it has one and the global map when it does not", () => {
    expect(calibrationPool("backend engineering")).toBe("software");
    expect(calibrationPool("Account Executive")).toBe("sales");
    expect(calibrationPool("Product Marketing")).toBe("product_gtm");
    expect(calibrationPool("civil engineering")).toBe("operations_other");
    expect(calibrationPool(null)).toBe("operations_other");
    expect(calibrateFit(0.7, "civil engineering")).toBe(
      1 / (1 + Math.exp(-(CALIBRATION_GLOBAL.a * 0.7 + CALIBRATION_GLOBAL.b))),
    );
    expect(Object.keys(CALIBRATION)).toContain("software");
  });
});
