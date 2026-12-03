import { describe, expect, it } from "vitest";
import { corpus, normaliseScores, queryText, scoreBm25, specDocument } from "./bm25.js";
import { requirementWords } from "./fit.js";
import type { StoredJobSpec } from "./understand.js";

/**
 * BM25 is the lexical arm of the vector rank: a document that names what the candidate has done scores above one
 * that does not, rarer terms weigh more, and the normalisation feeds the convex combination.
 */

const spec = (mustHaves: string[], skills: string[] = []): StoredJobSpec => ({
  mustHaves, niceToHaves: [], skills: skills.map((n) => ({ name: n, level: "working", years: null, required: true })),
  seniority: "mid", roleFamily: "backend engineering", yearsMin: null,
  location: { remote: "remote", countries: [], cities: [] }, citizenshipRequired: false, clearanceRequired: false,
  sponsorship: "unknown", responsibilities: [],
} as unknown as StoredJobSpec);

const rare = "kubernetes";
const common = "python";

describe("BM25 over spec documents", () => {
  it("scores a document that names the query's skills above one that does not", () => {
    const df = new Map([[common, 8], [rare, 2]]);
    const hit = requirementWords(`Built ingestion services in ${rare} and ${common}`);
    const miss = requirementWords("Managed client relationships and quarterly reviews");
    const base = { queryTokens: requirementWords(`Looking for ${rare} experience`), df, corpusSize: 10, avgDocLength: 8 };
    expect(scoreBm25({ ...base, docTokens: requirementWords(`Senior ${rare} engineer running ${common} pipelines`) })).toBeGreaterThan(0);
    expect(scoreBm25({ ...base, docTokens: miss })).toBe(0);
    expect(hit.length).toBeGreaterThan(0);
  });

  it("weights a rarer term higher than a common one at the same frequency", () => {
    const df = new Map([[common, 10], [rare, 1]]);
    const base = { queryTokens: requirementWords(`${common} ${rare}`), df, corpusSize: 10, avgDocLength: 6 };
    const withRare = scoreBm25({ ...base, docTokens: requirementWords(rare) });
    const withCommon = scoreBm25({ ...base, docTokens: requirementWords(common) });
    expect(withRare).toBeGreaterThan(withCommon);
  });

  it("normalises length: the same term scores higher in a shorter document, and repetition collapses (tokens are unique)", () => {
    const df = new Map([[rare, 3]]);
    const base = { queryTokens: requirementWords(rare), df, corpusSize: 10, avgDocLength: 4 };
    const short = scoreBm25({ ...base, docTokens: requirementWords(`${rare} managed`) });
    const long = scoreBm25({ ...base, docTokens: requirementWords(`${rare} managed client relationships`) });
    expect(short).toBeGreaterThan(long);
    const repeated = scoreBm25({ ...base, docTokens: requirementWords(`${rare} managed ${rare}`) });
    expect(repeated).toBe(short);
    expect(scoreBm25({ ...base, docTokens: requirementWords("unrelated text") })).toBe(0);
  });

  it("builds the document from title twice, requirements and skills; corpus stats follow the documents", () => {
    const doc = specDocument("Backend Engineer", spec(["5+ years of Go"], ["PostgreSQL"]));
    expect(doc.split("Backend Engineer").length - 1).toBe(2);
    expect(doc).toContain("5+ years of Go");
    expect(doc).toContain("PostgreSQL");
    const stats = corpus(["python python typescript", "python typescript"]);
    expect(stats.corpusSize).toBe(2);
    expect(stats.df.get("python")).toBe(2);
    expect(stats.df.get("typescript")).toBe(2);
  });

  it("normalises scores to 0..1 for the convex combination, 0 when flat", () => {
    expect(normaliseScores([2, 0, 4])).toEqual([0.5, 0, 1]);
    expect(normaliseScores([0, 0])).toEqual([0, 0]);
  });

  it("builds the query from role titles (doubled) and skills; point text may join", () => {
    const q = queryText({ roleTitles: ["Backend Engineer"], skills: ["PostgreSQL"], pointTexts: [] });
    expect(requirementWords(q)).toContain("backend");
    expect(requirementWords(q)).toContain("postgresql");
  });
});
