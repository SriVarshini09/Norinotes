import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadOnet } from "./onet.js";

const onet = loadOnet();

describe("O*NET import provenance", () => {
  it("every generated file carries the CC BY 4.0 attribution", () => {
    for (const name of ["occupations", "technology-skills", "titles", "esco-crosswalk"]) {
      const doc = JSON.parse(readFileSync(new URL(`./generated/onet/${name}.json`, import.meta.url), "utf8")) as never as { provenance: Record<string, string> };
      expect(doc.provenance.source).toMatch(/O\*NET 31\.0/);
      expect(doc.provenance.licence).toMatch(/CC BY 4\.0/);
      expect(doc.provenance.attribution).toMatch(/USDOL\/ETA/);
      expect(doc.provenance.generator).toBe("packages/graph/scripts/import-onet.mts");
    }
  });
});

describe("O*NET import integrity", () => {
  it("occupations carry a Job Zone from 1 to 5, or none", () => {
    let zoned = 0;
    for (const o of onet.occupations.values()) {
      if (o.zone === null) continue;
      expect(Number.isInteger(o.zone) && o.zone >= 1 && o.zone <= 5, `${o.soc} zone ${o.zone}`).toBe(true);
      zoned++;
    }
    expect(onet.occupations.size).toBeGreaterThan(1_000);
    expect(zoned).toBeGreaterThan(900);
  });

  it("every technology skill and title resolves to an occupation", () => {
    let tech = 0;
    for (const [soc, rows] of onet.technologySkills) {
      expect(onet.occupations.has(soc), soc).toBe(true);
      tech += rows.length;
    }
    expect(tech).toBeGreaterThan(30_000);
    let titles = 0;
    for (const socs of onet.socIdsByTitle.values()) for (const soc of socs) {
      expect(onet.occupations.has(soc), soc).toBe(true);
      titles++;
    }
    expect(titles).toBeGreaterThan(50_000);
  });

  it("every crosswalk soc code is a real O*NET occupation", () => {
    let rows = 0;
    for (const socs of onet.crosswalkByEscoCode.values()) for (const soc of socs) {
      expect(onet.occupations.has(soc), soc).toBe(true);
      rows++;
    }
    expect(rows).toBeGreaterThan(8_000);
  });
});

describe("O*NET lookups", () => {
  it("Software Developers are Job Zone 4 with technology skills", () => {
    const devs = onet.socIdsByTitle.get("software developers")!;
    expect(devs).toContain("15-1252.00");
    expect(onet.occupations.get("15-1252.00")!.zone).toBe(4);
    const skills = onet.technologySkills.get("15-1252.00")!;
    expect(skills.length).toBeGreaterThan(20);
    expect(skills.some((s) => /postgresql/i.test(s.n))).toBe(true);
    expect(skills.some((s) => s.hot)).toBe(true);
  });

  it("alternate titles resolve too", () => {
    const socs = onet.socIdsByTitle.get("software engineer") ?? onet.socIdsByTitle.get("swe") ?? [];
    expect(socs).toContain("15-1252.00");
  });

  it("the crosswalk connects ESCO and O*NET both ways", () => {
    expect(onet.crosswalkByEscoCode.get("2512.4")).toContain("15-1252.00");
    const back = onet.crosswalkBySoc.get("15-1252.00")!;
    expect(back).toContain("2512.4");
    expect(onet.crosswalkBySoc.get("15-1252.00")!.length).toBeGreaterThan(5);
  });

  it("lookups are deterministic across loads", () => {
    expect(loadOnet().socIdsByTitle.get("software developers")).toEqual(onet.socIdsByTitle.get("software developers"));
  });
});
