import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, companies, eq, jobs, outcomes, resumes, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { conversionSegments, emphasisOfApplications } from "./segments.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let seq = 0;
const DAY = 86_400_000;

async function submit(o: {
  userId: string; system?: "greenhouse" | "lever" | "ashby"; title?: string; daysAgo: number;
  outcomes?: { kind: "reply" | "interview" | "rejection" | "offer"; daysAgo: number }[];
 renderLoop?: { added: string[] } | null;
}) {
  const [c] = await t.db.insert(companies).values({ name: `Seg${seq} Inc`, atsType: o.system ?? "greenhouse", atsToken: `seg${seq}` }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: o.system ?? "greenhouse", externalId: `e${seq}`, title: o.title ?? "Software Engineer", applyUrl: `https://job-boards.greenhouse.io/seg/jobs/${seq}`, dedupeKey: `seg${seq}` }).returning();
  const at = new Date(Date.now() - o.daysAgo * DAY);
  const [a] = await t.db.insert(applications).values({ userId: o.userId, jobId: j!.id, status: "submitted", submittedAt: at, approvedAt: at }).returning();
  for (const k of o.outcomes ?? []) {
    await t.db.insert(outcomes).values({ applicationId: a!.id, kind: k.kind, at: new Date(Date.now() - k.daysAgo * DAY), source: "inbox" });
  }
  if (o.renderLoop) {
    const [res] = await t.db.insert(resumes).values({
      applicationId: a!.id, content: {}, pages: 1,
      atsChecks: { tailoring: { renderLoop: { rounds: [{ round: 1, action: "selection", fit: 0.4, calibrated: 0.4, gaps: 2 }], stopReason: "below-target", added: o.renderLoop.added } } },
    }).returning();
    await t.db.update(applications).set({ resumeId: res!.id }).where(eq(applications.id, a!.id));
  }
  seq++;
  return a!.id;
}

async function user(): Promise<string> {
  const [u] = await t.db.insert(users).values({ email: `seg${seq}@example.test`, passwordHash: "x" }).returning();
  seq++;
  return u!.id;
}

describe("emphasisOfApplications", () => {
  it("reads kept, measured and off from the tailoring reports, latest resume winning", async () => {
    const userId = await user();
    const kept = await submit({ userId, daysAgo: 40, renderLoop: { added: ["Built X"] } });
    const measured = await submit({ userId, daysAgo: 40, renderLoop: { added: [] } });
    const off = await submit({ userId, daysAgo: 40 });
    // A second, later resume must not override: the application's own resumeId is the one the employer read.
    const [second] = await t.db.insert(resumes).values({ applicationId: kept, content: {}, atsChecks: {} }).returning();
    void second;

    const got = await emphasisOfApplications(t.db, [kept, measured, off]);
    expect(got.get(kept)).toBe("kept");
    expect(got.get(measured)).toBe("measured");
    expect(got.get(off)).toBe("off");
  });
});

describe("conversionSegments", () => {
  it("groups settled conversion by source, role family and emphasis, with counts-only under the sample minimum", async () => {
    const userId = await user();
    // Greenhouse: 6 applications, all settled (outcomes or 30+ days), 3 replied, 2 interviews.
    for (let i = 0; i < 6; i++) {
      const outcomes = i < 3 ? [{ kind: i < 2 ? "interview" : "reply", daysAgo: i + 5 } as const] : i === 3 ? [{ kind: "rejection", daysAgo: 5 } as const] : [];
      await submit({ userId, system: "greenhouse", daysAgo: 40 + i, outcomes, renderLoop: i % 2 === 0 ? { added: ["Emphasis line"] } : { added: [] } });
    }
    // Lever, small: 2 applications, no outcomes, old enough to be settled.
    for (let i = 0; i < 2; i++) await submit({ userId, system: "lever", daysAgo: 45, title: "Registered Nurse" });
    // Fresh pending application: settled nothing yet.
    const pendingId = await submit({ userId, system: "lever", daysAgo: 3 });

    const report = await conversionSegments(t.db, userId, { now: new Date() });
    expect(report.windowDays).toBeNull();
    // Settled excludes the fresh one everywhere; overall = 8 submitted.
    expect(report.overall).toMatchObject({ applications: 9, settled: 8, pending: 1, responses: 4, interviews: 2 });
    expect(report.overall.responseRate).toBeCloseTo(0.5);
    expect(report.overall.interviewRate).toBeCloseTo(0.25);

    const lever = report.bySource.find((s) => s.key === "lever")!;
    expect(lever).toMatchObject({ applications: 3, settled: 2, responses: 0 });
    expect(lever.responseRate).toBeNull();
    expect(lever.smallSample).toBe(true);
    const greenhouse = report.bySource.find((s) => s.key === "greenhouse")!;
    expect(greenhouse).toMatchObject({ applications: 6, settled: 6, responses: 4, interviews: 2 });
    expect(greenhouse.smallSample).toBe(false);

    const families = report.byRoleFamily.map((s) => s.key);
    expect(families.length).toBe(2);
    expect(families).toContain("software_engineering");
    const healthcare = report.byRoleFamily.find((s) => s.key === "healthcare")!;
    expect(healthcare).toMatchObject({ applications: 2, settled: 2, responses: 0 });
    expect(healthcare.responseRate).toBeNull();

    expect(report.byEmphasis.map((e) => e.group)).toEqual(["kept", "measured", "off"]);
    expect(report.byEmphasis.find((e) => e.group === "kept")!.applications).toBe(3);
    expect(report.byEmphasis.find((e) => e.group === "measured")!.applications).toBe(3);
    expect(report.byEmphasis.find((e) => e.group === "off")!.applications).toBe(3);
    void pendingId;
  });

  it("cuts the cohort to the window and refuses other window sizes", async () => {
    const userId = await user();
    await submit({ userId, system: "greenhouse", daysAgo: 60 });
    await submit({ userId, system: "greenhouse", daysAgo: 5 });
    const wide = await conversionSegments(t.db, userId, { now: new Date(), days: 90 });
    expect(wide.overall.applications).toBe(2);
    const narrow = await conversionSegments(t.db, userId, { now: new Date(), days: 7 });
    expect(narrow.overall.applications).toBe(1);
    expect(narrow.windowDays).toBe(7);
    expect((await conversionSegments(t.db, userId, { now: new Date(), days: 0 })).windowDays).toBeNull();
    await expect(conversionSegments(t.db, userId, { now: new Date(), days: 45 })).rejects.toThrow("days:");
  });
});
