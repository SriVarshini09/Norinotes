import { describe, expect, it } from "vitest";
import { FIT_FIXTURES, FAILURE_CLASSES, PERSONAS, type FitPostingFixture } from "./fixtures.js";
import { DEFAULT_MIN_FIT } from "../index.js";
import { scoreFixturePair, specRequirements, fitEmbedTexts, fitReport, type FitPairResult } from "./harness.js";

/** Fixture integrity and scorer sanity. Pure: no embeddings, no model. */

const knit = (p: FitPostingFixture) => {
  const musts = new Set(p.spec.mustHaves);
  for (const c of p.candidates) {
    for (const e of [...c.expectedEvidence, ...c.expectedGaps]) {
      if (!musts.has(e)) throw new Error(`${c.id}: "${e}" is not a must-have of ${p.id}`);
    }
    for (const t of c.tags) {
      if (!FAILURE_CLASSES.includes(t)) throw new Error(`${c.id}: unknown tag ${t}`);
    }
  }
  return p;
};

describe("fit benchmark fixtures", () => {
  const fixtures = FIT_FIXTURES.map(knit);

  it("has one candidate of every label class per posting, with valid personas", () => {
    for (const p of fixtures) {
      expect(p.candidates.map((c) => c.label).sort(), p.id).toEqual(["irrelevant", "plausible", "strong", "weak"]);
      for (const c of p.candidates) expect(PERSONAS, `${c.id} persona`).toContain(c.persona);
    }
  });

  it("only uses known failure classes", () => {
    for (const p of fixtures) for (const t of p.tags) expect(FAILURE_CLASSES, `${p.id}`).toContain(t);
  });

  it("keeps every posting readable by the scorer except the deliberate thin one", () => {
    for (const p of fixtures) {
      if (p.id === "fb-020") {
        expect(p.descriptionText.length, "fb-020 is the quality-cap fixture and must stay under 200 chars").toBeLessThan(200);
        continue;
      }
      expect(p.descriptionText.length, p.id).toBeGreaterThanOrEqual(600);
    }
  });

  it("hands the scorer the same requirement texts the scoring path builds", () => {
    for (const p of fixtures) {
      const reqs = specRequirements(p);
      expect(reqs.length).toBeGreaterThan(0);
      for (const m of p.spec.mustHaves) expect(reqs, `${p.id}: ${m}`).toContain(m);
    }
  });
});

describe("scoring through the harness (no embeddings)", () => {
  const results: FitPairResult[] = FIT_FIXTURES.flatMap((p) => p.candidates.map((c) => scoreFixturePair(p, c)));

  it("scores every pair without crashing and returns a full fit-map", () => {
    expect(results.length).toBe(FIT_FIXTURES.length * 4);
    for (const r of results) {
      expect(r.fit).toBeGreaterThanOrEqual(0);
      expect(r.fit).toBeLessThanOrEqual(1);
      expect(r.calibrated).toBeGreaterThanOrEqual(0);
      expect(r.requirements.length).toBeGreaterThan(0);
    }
  });

  it("ranks the honest strong candidate above the honest weak and irrelevant candidates where title alignment is not the subject", () => {
    for (const p of FIT_FIXTURES) {
      // The domain-words-in-title postings are the known scorer failure under test (calibration-run1): there the
      // complete candidate is expected to be crushed by the title misread, and the run reports it.
      if (p.tags.includes("domain-words-in-title")) continue;
      const by = (l: string) => results.filter((r) => r.postingId === p.id && r.label === l).map((r) => r.fit);
      const strong = Math.max(...by("strong"));
      expect(strong, `${p.id}: strong should clear the weak candidate`).toBeGreaterThan(Math.max(...by("weak")));
      expect(strong, `${p.id}: strong should clear the irrelevant candidate`).toBeGreaterThan(Math.max(...by("irrelevant")));
    }
  });

  it("marks expected and gap must-haves in the fit map", () => {
    const r = results.find((x) => x.pairId === "fb-001-strong")!;
    expect(r.requirements.filter((q) => q.mustHave && q.expected).length).toBe(4);
    const pl = results.find((x) => x.pairId === "fb-001-plausible")!;
    expect(pl.requirements.some((q) => q.gap && q.mustHave)).toBe(true);
  });

  it("summarizes into a report with all four classes", () => {
    const report = fitReport(results);
    expect(report.n).toBe(results.length);
    expect(report.byLabel.map((c) => c.label)).toEqual(["strong", "plausible", "weak", "irrelevant"]);
    expect(report.prUnionCalibrated.recall).toBeGreaterThan(0);
  });

  it("builds the embed-text list with the exact requirement keys the scorer reads", () => {
    const p = FIT_FIXTURES[0]!;
    const c = p.candidates[0]!;
    const texts = fitEmbedTexts(p, c, (t, co, d, spec) => `${t} at ${co}. ${d.slice(0, 50)} ${spec.roleFamily}`, () => "point text");
    const keyed = new Map(texts);
    for (const r of specRequirements(p)) expect(keyed.has(`req|${p.id}|${r}`)).toBe(true);
    for (const q of c.points) expect(keyed.has(`point|${c.id}|${q.id}`)).toBe(true);
    expect(keyed.has(`job|${p.id}`)).toBe(true);
  });

  it("uses the production lane floor by default", () => {
    expect(DEFAULT_MIN_FIT).toBe(0.6);
  });
});
