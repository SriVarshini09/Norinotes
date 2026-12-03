import { describe, expect, it } from "vitest";
import { dataUrl, labelKey, loadEsco } from "./esco.js";
import { readFileSync } from "node:fs";

const esco = loadEsco();

describe("ESCO import provenance", () => {
  it("every generated file carries the licence attribution", () => {
    for (const name of ["skills", "occupations", "occupation-skills"]) {
      const doc = JSON.parse(readFileSync(dataUrl(name), "utf8")) as { provenance: Record<string, string> };
      expect(doc.provenance.source).toMatch(/ESCO v1\.2\.0/);
      expect(doc.provenance.licence).toMatch(/2011\/833\/EU/);
      expect(doc.provenance.attribution).toMatch(/© European Union/);
      expect(doc.provenance.generator).toBe("packages/graph/scripts/import-esco.mts");
    }
  });

  it("counts in the provenance match the records", () => {
    expect(esco.provenance.counts.skills).toBe(esco.skills.size);
    expect(esco.provenance.counts.skills).toBeGreaterThan(14_000);
  });
});

describe("ESCO import integrity", () => {
  it("every parent id resolves to a skill", () => {
    let checked = 0;
    for (const s of esco.skills.values()) for (const p of s.parents) {
      expect(esco.skills.has(p), `${s.id} parent ${p}`).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(15_000);
  });

  it("every occupation-skill relation resolves on both sides", () => {
    let checked = 0;
    for (const [occId, rel] of esco.occupationSkills) {
      expect(esco.occupations.has(occId)).toBe(true);
      for (const skillId of [...rel.essential, ...rel.optional]) {
        expect(esco.skills.has(skillId), `${occId} skill ${skillId}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(125_000);
  });

  it("no occupation has a skill in both essential and optional", () => {
    for (const rel of esco.occupationSkills.values()) {
      for (const s of rel.essential) expect(rel.optional).not.toContain(s);
    }
  });
});

describe("ESCO lookups", () => {
  it("resolves labels, aliases and parenthetical stems, deterministically", () => {
    expect(esco.skillIdsByLabel.get("postgresql")).toHaveLength(1);
    expect(esco.skillIdsByLabel.get("postgres")).toHaveLength(1);
    const python = esco.skillIdsByLabel.get("python")!;
    expect(python).toHaveLength(1);
    expect(esco.skills.get(python[0]!)!.label).toMatch(/^Python/);
    // Same input, same answer: lookups are pure map reads with no runtime randomness.
    expect(loadEsco().skillIdsByLabel.get("python")).toEqual(python);
  });

  it("unknown labels miss cleanly", () => {
    expect(esco.skillIdsByLabel.get("quantum blockchain orchestration")).toBeUndefined();
  });

  it("the hierarchy answers broader questions: PostgreSQL sits under database management systems", () => {
    const id = esco.skillIdsByLabel.get("postgresql")![0]!;
    const labels = esco.ancestorsOf(id).map((a) => esco.skills.get(a)!.label);
    expect(labels).toContain("database management systems");
  });

  it("occupations resolve by label and ESCO code, and carry essential skills", () => {
    const dev = esco.occupationIdsByLabel.get("software developer") ?? [];
    expect(dev.length).toBeGreaterThan(0);
    const occ = esco.occupations.get(dev[0]!)!;
    expect(occ.code).toMatch(/^\d{4}/);
    const byCode = esco.occupations.get(esco.occupationByCode.get(occ.code)!);
    expect(byCode?.id).toBe(occ.id);
    const essential = esco.occupationSkills.get(occ.id)!.essential;
    expect(essential.length).toBeGreaterThan(3);
  });

  it("label keys are normalized the way lookups use them", () => {
    expect(labelKey("PostgreSQL ")).toBe("postgresql");
    expect(labelKey("DevOps,")).toBe("devops");
  });
});
