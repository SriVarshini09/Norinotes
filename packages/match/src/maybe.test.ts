import { describe, expect, it } from "vitest";
import { NOW } from "./benchmark/fixtures.js";
import { matchTargetOf, scoreFit, type EvidencePoint, type ScoreFitArgs, type StoredJobSpec } from "./index.js";
import { MAYBE_MIN_FIT, MAYBE_SOFTENING, scoreMaybeFit } from "./maybe.js";

/**
 * The maybe pass's softeners (maybe.ts), at the unit they live in: scoreFit's `soften` options. Every assertion is
 * against the production gate too - the plain (unsoftened) score is what the shortlist, the floor and the decision read,
 * so the softener may only lift, and only the two measured cases.
 */

const REQ = "6+ years operating production systems";
/** Requirement text vector; the point vectors are built to a cosine that yields a weak semantic match (below 0.5). */
const REQ_VEC = [1, 0];
/** cosine 0.42 -> semantic relevance 0.48: trace evidence, still short of the `relevant` bar. */
const WEAK_TRACE = [0.42, Math.sqrt(1 - 0.42 * 0.42)];

const spec = (over: Partial<StoredJobSpec> = {}): StoredJobSpec => ({
  mustHaves: [REQ],
  niceToHaves: [],
  skills: [],
  seniority: "senior",
  roleFamily: "infrastructure engineering",
  yearsMin: 6,
  location: { remote: "remote", countries: ["United States"], cities: [] },
  citizenshipRequired: false,
  clearanceRequired: false,
  sponsorship: "unknown",
  responsibilities: [],
  ...over,
});

const role = (title: string, start: string, end: string | null, text: string, skills: string[], embedding: number[] | null = null): EvidencePoint =>
  ({ id: "p1", kind: "role", title, org: "Acme", startDate: start, endDate: end, text, skills, scope: { ownership: "owned the work" }, metrics: {}, embedding });

const args = (points: EvidencePoint[], vectors?: ReadonlyMap<string, number[]>, over: Partial<ScoreFitArgs> = {}): ScoreFitArgs => ({
  spec: spec(),
  points,
  vectors,
  similarity: 0.7,
  experienceYears: null,
  laneName: "Platform engineering",
  jobTitle: "Infrastructure Engineer",
  target: matchTargetOf({ lanes: [{ titles: ["Platform Engineer"] }], points }, NOW),
  quality: { heuristic: false, descriptionChars: 4000 },
  placeFactor: 1,
  resumeText: null,
  now: NOW,
  ...over,
});

describe("the maybe pass softeners", () => {
  it("the tenure softener lifts a stated minimum the person's dated roles reach into, only on trace evidence", () => {
    const point = role("Infrastructure Engineer", "2019-06", null, "Runs the deploy fleet: upgrades, pipelines, on-call.", ["kubernetes"], WEAK_TRACE);
    const plain = scoreFit(args([point], new Map([[REQ, REQ_VEC]])));
    expect(plain.softened).toBeNull();
    expect(plain.requirementScore).toBeLessThan(0.4);

    const soft = scoreMaybeFit(args([point], new Map([[REQ, REQ_VEC]])));
    expect(soft.softened).toEqual({ tenureLifted: 1, seniorityLevel: false });
    expect(soft.fit).toBeGreaterThan(plain.fit);
    expect(soft.calibrated).toBeGreaterThanOrEqual(MAYBE_MIN_FIT);
    const lifted = soft.fitMap.find((e) => e.requirement === REQ);
    expect(lifted?.note).toContain("Second look");
  });

  it("a requirement with no trace evidence never lifts", () => {
    const bare = role("Barista", "2019-06", null, "Pulled shots and ran the morning counter.", []);
    const soft = scoreMaybeFit(args([bare], new Map([[REQ, REQ_VEC]])));
    expect(soft.fitMap[0]!.score).toBe(0);
    expect(soft.softened?.tenureLifted).toBe(0);
  });

  it("dated work more than the grace short of the stated minimum does not lift", () => {
    const junior = role("Infrastructure Engineer", "2024-01-01", null, "Runs the deploy fleet: upgrades, pipelines, on-call.", ["kubernetes"], WEAK_TRACE);
    const soft = scoreMaybeFit(args([junior], new Map([[REQ, REQ_VEC]])));
    expect(soft.softened?.tenureLifted).toBe(0);
    expect(soft.fitMap[0]!.note).not.toContain("Second look");
  });

  it("a one-level seniority gap reads in-band on the second look", () => {
    const point = role("Infrastructure Engineer", "2023-06", null, "Runs the deploy fleet: upgrades, pipelines, on-call.", ["kubernetes"]);
    const a = args([point], undefined, { jobTitle: "Senior Infrastructure Engineer" });
    const plain = scoreFit(a);
    const soft = scoreMaybeFit(a);
    expect(plain.softened).toBeNull();
    expect(plain.components.seniority).toBeLessThan(1);
    expect(soft.softened?.seniorityLevel).toBe(true);
    expect(soft.fit).toBeGreaterThan(plain.fit);
  });

  it("two levels up is not forgiven, and the production gate never softens", () => {
    const point = role("Infrastructure Engineer", "2025-09-01", null, "Runs the deploy fleet: upgrades, pipelines, on-call.", ["kubernetes"]);
    const a = args([point], undefined, { jobTitle: "Senior Infrastructure Engineer" });
    const plain = scoreFit(a);
    const soft = scoreMaybeFit(a);
    expect(soft.softened?.seniorityLevel).toBe(false);
    expect(soft.fit).toBe(plain.fit);
  });

  it("the softening constants are the maybe pass's own", () => {
    expect(MAYBE_SOFTENING.tenureGraceYears).toBe(1);
    expect(MAYBE_SOFTENING.seniorityLevelGrace).toBe(true);
    expect(MAYBE_MIN_FIT).toBe(0.3);
  });
});
