import { describe, expect, it } from "vitest";
import { cleanForEmbedding } from "./text-hygiene.js";

/**
 * Markdown and boilerplate go before the text is embedded; the words that decide a match stay. Everything here is
 * the shape a public ATS posting actually carries.
 */

const POSTING = `## Senior Backend Engineer

### About the role
We are building the ledger that powers cross-border payments. You will own services end to end.

#### What you'll do
- Design and build payment APIs in **Go** and *PostgreSQL*
- Lead migrations to Kubernetes

Requirements
- 5+ years building backend services in Go
- Strong SQL and data-modelling skills

##### What we offer
Competitive salary, equity, free lunch and a yearly offsite.

###### About us
Acme Ledger is the leading cross-border payments platform, backed by top investors.
We are an equal opportunity employer and all qualified applicants will receive consideration for employment without regard to race, color, religion, sex or national origin.
*Acme Ledger is an E-Verify employer.*`;

describe("cleanForEmbedding", () => {
  it("drops markdown markers, bullets and boilerplate sections, and keeps the requirements", () => {
    const out = cleanForEmbedding(POSTING);
    expect(out).not.toMatch(/#/);
    expect(out).not.toMatch(/\*\*|\*PostgreSQL\*|^- /m);
    expect(out).toContain("5+ years building backend services in Go");
    expect(out).toContain("payment APIs");
    expect(out).toContain("Kubernetes");
    expect(out).not.toContain("What we offer");
    expect(out).not.toContain("free lunch");
    expect(out).not.toContain("About us");
    expect(out).not.toContain("equal opportunity employer");
    expect(out).not.toContain("E-Verify");
  });

  it("flattens links and code fences but keeps their text", () => {
    expect(cleanForEmbedding("Read the [design doc](https://example.com/x) first. See `pg_dump` outputs.")).toContain("design doc");
    expect(cleanForEmbedding("Read the [design doc](https://example.com/x) first. See `pg_dump` outputs.")).toContain("pg_dump");
    expect(cleanForEmbedding("```\nSELECT 1;\n```")).toBe("");
  });

  it("collapses whitespace and is idempotent", () => {
    const once = cleanForEmbedding("Requirements\n\n-   Strong   SQL\t\t skills\n\n\nMore text.");
    expect(once).toBe("Requirements Strong SQL skills More text.");
    expect(cleanForEmbedding(once)).toBe(once);
  });

  it("keeps requirement-bearing headings and normal sentences", () => {
    const out = cleanForEmbedding("## Requirements\nDeep experience with distributed systems.\n\n## Benefits\nHealth cover.");
    expect(out).toContain("Requirements");
    expect(out).toContain("distributed systems");
    expect(out).not.toContain("Health cover");
  });

  it("leaves plain text alone", () => {
    expect(cleanForEmbedding("Owned the payments ledger migration.")).toBe("Owned the payments ledger migration.");
  });
});
