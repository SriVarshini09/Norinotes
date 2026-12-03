import { describe, expect, it } from "vitest";
import { ontologyBridge, jobZoneForTitle, ontologyRelation } from "./ontology.js";
import { DEFAULT_SKILL_MAP, PLAIN_SKILL_MAP, canonicalSkill, findSkillsInText, skillRelation, withOntology } from "./skills.js";
import { jobLevelBand } from "./alignment.js";
import { coverageGain, coverageStats } from "./coverage.js";

const bridge = ontologyBridge();

describe("requirement -> canonical skill: alias table first, ontology second", () => {
  it("hand aliases still win and stay hand keys", () => {
    expect(canonicalSkill("k8s")).toBe("kubernetes");
    expect(canonicalSkill("Postgres")).toBe("postgresql");
    expect(canonicalSkill("golang")).toBe("go");
  });

  it("what the hand table misses resolves through the ontologies, deterministically", () => {
    expect(canonicalSkill("OpenShift")).toMatch(/^onet:/);
    expect(canonicalSkill("Red Hat OpenShift")).toBe(canonicalSkill("OpenShift"));
    expect(canonicalSkill("Python (computer programming)")).toBe("python");
    expect(canonicalSkill("Python (computer programming)")).toBe(canonicalSkill("Python"));
    expect(canonicalSkill("upsell")).toMatch(/^esco:/);
    // same input, same answer, twice in a row
    expect(canonicalSkill("OpenShift")).toBe(canonicalSkill("OpenShift"));
    expect(findSkillsInText("Experience with OpenShift", DEFAULT_SKILL_MAP)).toEqual(findSkillsInText("Experience with OpenShift", DEFAULT_SKILL_MAP));
  });

  it("an ordinary role word in a title never resolves to an ontology-only product name", () => {
    // "Oracle SQL Developer" (an O*NET Hot Technology) may not turn the bare word "developer" - as in the job title
    // "React Developer" - into a required skill nobody's career graph carries: the heuristic spec would read every
    // developer title as missing that tool, and widened pool rows fell below the widening floor over it.
    expect(findSkillsInText("React Developer", DEFAULT_SKILL_MAP)).toEqual(["react"]);
    expect(findSkillsInText("Senior Java Developer, Payments", DEFAULT_SKILL_MAP)).toEqual(["java"]);
    expect(canonicalSkill("Oracle SQL Developer")).toMatch(/^onet:/);
  });

  it("truly unknown skills keep their own key, as before", () => {
    expect(canonicalSkill("flurble wibbly wobbly")).toBe("flurble wibbly wobbly");
    expect(findSkillsInText("flurble wibbly wobbly", DEFAULT_SKILL_MAP)).toEqual([]);
  });

  it("the hand table and the ontologies resolve to one shared key for the same skill", () => {
    // PostgreSQL exists in both; the hand key wins and the ESCO concept is joined behind it.
    expect(canonicalSkill("PostgreSQL")).toBe("postgresql");
    expect(bridge.handToEsco.get("postgresql")).toMatch(/^skill\//);
    expect(bridge.esco.skills.get(bridge.handToEsco.get("postgresql")!)!.label).toBe("PostgreSQL");
  });

  it("free text picks up ontology-only skills the hand scan never saw", () => {
    const keys = findSkillsInText("Experience with Apache Kafka and Red Hat OpenShift", DEFAULT_SKILL_MAP);
    expect(keys).toContain("kafka");
    expect(keys.some((k) => k.startsWith("onet:"))).toBe(true);
    expect(findSkillsInText("Experience with Apache Kafka and Red Hat OpenShift", PLAIN_SKILL_MAP)).toEqual(["kafka"]);
  });
});

describe("relations: hand ladders first, ESCO hierarchy second", () => {
  it("hand answers are unchanged", () => {
    expect(skillRelation("postgresql", "mysql")).toBe(0.5);
    expect(skillRelation("sql", "postgresql")).toBe(0.75);
    expect(skillRelation("react", "javascript")).toBe(0.4);
    expect(skillRelation("python", "cooking")).toBe(0);
    // two programming languages stay broad under the hand table: the hand ladder wins over ESCO's
    expect(skillRelation("python", "java")).toBe(0.25);
  });

  it("the ESCO hierarchy answers across the hand join", () => {
    // A hand skill against an ontology-only skill with a shared ESCO parent also relates.
    const java = bridge.labelToKey.get("java")!;
    const escoJava = `esco:${bridge.handToEsco.get("java")!}`;
    expect(ontologyRelation("python", escoJava, bridge)).toBe(0.5);
    expect(ontologyRelation("python", java, bridge)).toBe(0.5);
  });

  it("no opinion when neither side has an ESCO identity", () => {
    expect(ontologyRelation("onet:red-hat-openshift", "kubernetes", bridge)).toBe(null);
    expect(skillRelation("onet:red-hat-openshift", "kubernetes")).toBe(0);
  });
});

describe("seniority from O*NET Job Zones", () => {
  it("known occupations resolve to their Job Zone, level words ignored", () => {
    expect(jobZoneForTitle("Software Engineer")).toBe(4);
    expect(jobZoneForTitle("Senior Software Engineer")).toBe(4);
    expect(jobZoneForTitle("Registered Nurse")).toBe(4);
    expect(jobZoneForTitle("Marketing Manager")).toBe(4);
  });

  it("no occupation, no zone", () => {
    expect(jobZoneForTitle("Ninja Rockstar Engineer of Doom")).toBe(null);
    expect(jobZoneForTitle(null)).toBe(null);
    expect(jobZoneForTitle("")).toBe(null);
  });

  it("the Job Zone replaces the catch-all band when title and spec both say nothing", () => {
    expect(jobLevelBand("Software Engineer", { seniority: "unknown", yearsMin: null })).toEqual([2.5, 4]);
    // an occupation O*NET does not know keeps the old catch-all
    expect(jobLevelBand("Ninja Rockstar Engineer of Doom", { seniority: "unknown", yearsMin: null })).toEqual([1, 4]);
    // a title or spec that does state a level is still authoritative
    expect(jobLevelBand("Senior Software Engineer", { seniority: "unknown", yearsMin: null })).toEqual([3, 3.5]);
    expect(jobLevelBand("Nurse", { seniority: "entry", yearsMin: null })).toEqual([1, 3.5]);
  });
});

describe("coverage accounting", () => {
  const samples = [
    { text: "Experience with PostgreSQL", family: "backend" },
    { text: "Experience with Red Hat OpenShift", family: "backend" },
    { text: "flurble wibbly wobbly", family: "backend" },
  ];

  it("counts what each vocabulary resolves, and what the ontologies add", () => {
    const before = coverageStats(samples, PLAIN_SKILL_MAP);
    const after = coverageStats(samples, DEFAULT_SKILL_MAP);
    expect(before).toEqual({ total: 3, mapped: 1, byFamily: { backend: { total: 3, mapped: 1 } } });
    expect(after.mapped).toBe(2);
    const gain = coverageGain(samples, PLAIN_SKILL_MAP, DEFAULT_SKILL_MAP);
    expect(gain.get("Experience with Red Hat OpenShift")).toContain("onet:red-hat-openshift");
    expect(gain.has("Experience with PostgreSQL")).toBe(false);
  });

  it("the ontologies attach only when asked, and never twice", () => {
    expect(PLAIN_SKILL_MAP.ontology).toBeUndefined();
    const withIt = withOntology(PLAIN_SKILL_MAP);
    expect(withIt.ontology).toBeDefined();
    expect(withOntology(withIt)).toBe(withIt);
  });
});
