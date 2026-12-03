import { describe, expect, it } from "vitest";
import { GROUND_TRUTH, GT_BY_ID } from "./ground-truth.js";
import {
  aggregate, allFixtureIds, extractFixture, HEURISTIC_PARSER, loadFixture, score, validateGroundTruth,

} from "./harness.js";
import type { DraftPoint } from "../index.js";

const point = (over: Partial<DraftPoint>): DraftPoint => ({
  kind: "role", title: "", org: null, startDate: null, endDate: null, text: "", skills: [], scope: {}, metrics: [], sourceQuote: null, ...over,
});

describe("ground truth", () => {
  it("is internally consistent and every fixture file exists", () => {
    expect(validateGroundTruth()).toEqual([]);
    expect(GROUND_TRUTH.length).toBeGreaterThanOrEqual(20);
    expect(new Set(GROUND_TRUTH.map((g) => g.id)).size).toBe(GROUND_TRUTH.length);
  });

  it("covers the failure classes the benchmark exists for", () => {
    const tags = new Set(GROUND_TRUTH.flatMap((g) => g.tags));
    for (const tag of ["dates", "concurrent", "employer-confusion", "skills-in-bullets", "education-vs-certs", "contact", "layout", "structure", "non-tech", "extraction"]) {
      expect(tags.has(tag), `missing class ${tag}`).toBe(true);
    }
  });

  it("has at least 20 labelled resumes with roles", () => {
    expect(GROUND_TRUTH.filter((g) => g.roles.length > 0).length).toBeGreaterThanOrEqual(20);
  });
});

describe("extraction", () => {
  it("reads every fixture except the scanned one, which is documented to refuse", async () => {
    for (const id of allFixtureIds()) {
      const { gt, file } = loadFixture(id);
      const e = await extractFixture(file);
      if (gt.expectError) {
        expect(e.error).toBeTruthy();
        continue;
      }
      expect(e.error, `${id} should extract`).toBeFalsy();
      expect(e.text.length).toBeGreaterThan(200);
    }
  });
});

describe("the heuristic parser runs on every fixture", () => {
  it("produces points and a contact for every readable fixture", async () => {
    for (const id of allFixtureIds()) {
      const { gt, file } = loadFixture(id);
      const e = await extractFixture(file);
      const out = HEURISTIC_PARSER.run(file, e);
      if (gt.expectError) {
        expect(out.error).toBeTruthy();
        expect(out.points).toEqual([]);
        continue;
      }
      expect(out.error, id).toBeFalsy();
      expect(out.points.length, `${id} yields points`).toBeGreaterThan(0);
      expect(out.contact, `${id} yields contact`).not.toBeNull();
    }
  });
});

describe("scoring", () => {
  it("scores a perfect parse as perfect", () => {
    const gt = GT_BY_ID.get("22-public-policy")!;
    const out = {
      points: [
        ...gt.roles.map((r) => point({ kind: "role", title: r.title, org: r.employer, startDate: r.start, endDate: r.end })),
        ...gt.education.map((e) => point({ kind: "education", title: e.degree, org: e.school, startDate: e.start, endDate: e.end })),
        ...gt.certifications.map((ct) => point({ kind: "certification", title: ct.title, org: ct.org, startDate: ct.start, endDate: ct.end })),
        point({ kind: "skill", title: "Skills", skills: gt.skills }),
      ],
      contact: {
        fullName: gt.contact.fullName, email: gt.contact.email, phone: gt.contact.phone, linkedin: gt.contact.linkedin,
        github: gt.contact.github, website: gt.contact.website, location: gt.contact.location, city: gt.contact.city,
        state: gt.contact.state, country: gt.contact.country,
      },
    };
    const s = score(out, gt);
    const agg = aggregate([s]);
    expect(s.roles.matched).toBe(gt.roles.length);
    expect(agg.fieldF1).toBe(1);
    expect(agg.skills.f1).toBe(1);
    expect(agg.contact.accuracy).toBe(1);
    expect(agg.dates.f1).toBe(1);
    expect(s.dates.partial).toBe(0);
  });

  it("penalises a wrong employer, a missing role and an invented skill", () => {
    const gt = GT_BY_ID.get("22-public-policy")!;
    const good = gt.roles[0]!;
    const out = {
      points: [
        point({ kind: "role", title: good.title, org: "Office of State Senator Whitfield", startDate: good.start, endDate: good.end }),
        point({ kind: "skill", title: "Skills", skills: ["Tableau", "Rust"] }),
      ],
      contact: null,
    };
    const s = score(out, gt);
    expect(s.roles.matched).toBe(1);
    expect(s.roles.fields.employer!.tp).toBe(0);
    expect(s.roles.fields.employer!.fp).toBe(1);
    expect(s.roles.fields.employer!.fn).toBe(gt.roles.length); // the wrong employer, plus three unlabelled roles
    const agg = aggregate([s]);
    expect(agg.roles.matched).toBe(1);
    expect(agg.roles.gold).toBe(gt.roles.length);
    expect(agg.skills.tp).toBe(1);
    expect(agg.contact.accuracy).toBe(0.2); // the two contact fields the resume omits are correct by absence
    expect(s.points.predicted).toBe(1);
  });

  it("counts a date at the precision the resume states", () => {
    const gt = GT_BY_ID.get("16-weird-dates")!;
    const role = gt.roles[0]!;
    const out = {
      points: [point({ kind: "role", title: role.title, org: role.employer, startDate: role.start, endDate: role.end })],
      contact: null,
    };
    const s = score(out, gt);
    expect(s.roles.matched).toBe(1);
    expect(s.roles.fields.start!.tp).toBe(1);
    expect(s.roles.fields.end!.tp).toBe(1);
    expect(s.dates.partial).toBe(0);
  });

  it("flags a month guessed where only a year is stated as partial, not exact", () => {
    const gt = GT_BY_ID.get("16-weird-dates")!;
    const role = gt.roles[1]!; // "2021 to 09/2023": start is year-level in the label
    const out = {
      points: [point({ kind: "role", title: role.title, org: role.employer, startDate: "2021-01", endDate: role.end })],
      contact: null,
    };
    const s = score(out, gt);
    expect(s.roles.fields.start!.tp).toBe(0);
    expect(s.dates.partial).toBe(1);
  });
});
