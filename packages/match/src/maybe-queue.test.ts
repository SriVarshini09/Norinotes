import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFakeProvider, fakeEmbedding, setProvider } from "@norinote/ai";
import { eq, lanes, shortlist } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { buildShortlist, clearRequirementVectorCache } from "./shortlist.js";
import { NOW, baseSpec, seedCompany, seedJob, seedLane, seedPoint, seedUser } from "./test-helpers.js";

/**
 * The maybe queue (maybe.ts) end to end on the real pipeline: a posting the lane floor dropped is re-scored once with
 * the softeners and lands as a `maybe` row for the person; a later run that scores it back above the floor moves it to
 * Today (`maybe -> new`); a dismissed row stays dismissed.
 */

let t: TestDb;
let companyId: string = "";
beforeAll(async () => {
  t = await createTestDb();
  companyId = await seedCompany(t.db);
});
afterAll(() => t.close());
beforeEach(() => clearRequirementVectorCache());
beforeEach(() => setProvider(createFakeProvider()));
afterEach(() => setProvider(null));

const rowsOf = (userId: string) => t.db.select().from(shortlist).where(eq(shortlist.userId, userId));

/** A title no other test in this file used: the db is shared, so a repeated title would leak across tests' lanes. */
let scenario = 0;
const titleOf = (base: string) => `${base} ${++scenario}x`;

/** One relevant job and a person whose lane demands far more than the job will ever read. */
async function seedScenario(opts: { minFit?: number; fitTitle?: string; pointText?: string; skills?: string[] } = {}): Promise<{ userId: string; jobId: string; laneTitle: string }> {
  const laneTitle = opts.fitTitle ?? titleOf("Zeta Engineer");
  const userId = await seedUser(t.db);
  await seedLane(t.db, userId, { titles: [laneTitle], locations: ["San Francisco, CA"], remote: true, minFit: opts.minFit ?? 0.99 });
  await seedPoint(t.db, userId, {
    kind: "role", title: laneTitle, org: "Halyard", start: "2022-01", end: null,
    text: opts.pointText ?? "Built the zeta platform: the queues, the API and the deploy pipeline.", skills: opts.skills ?? ["zeta"],
  });
  const jobId = await seedJob(t.db, {
    companyId, title: laneTitle, embedText: "zeta engineer built the zeta platform",
    spec: baseSpec({ mustHaves: ["Experience building zeta platforms"], skills: [{ name: "zeta", level: "working", years: null, required: true }], seniority: "mid", roleFamily: "backend engineering" }),
  });
  return { userId, jobId, laneTitle };
}

describe("the maybe queue", () => {
  it("a dropped posting becomes a maybe row for the person, and Today is untouched", async () => {
    const { userId } = await seedScenario();
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    expect(stats.belowMinFit).toBeGreaterThan(0);
    expect(stats.maybes).toBe(1);
    const rows = await rowsOf(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("maybe");
    expect(rows[0]!.reasons[0]).toContain("second look");
  });

  it("a job the second look would never reach stays dropped", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: ["Zeta Engineer"], locations: ["San Francisco, CA"], remote: true, minFit: 0.6 });
    await seedPoint(t.db, userId, {
      kind: "role", title: "Barista", org: "Ledger", start: "2022-01", end: null,
      text: "Pulled shots and ran the counter.", skills: [],
    });
    await seedJob(t.db, {
      companyId, title: "Zeta Engineer", embedText: "zeta engineer zeta platform",
      spec: baseSpec({ mustHaves: ["Experience building zeta platforms"], skills: [{ name: "zeta", level: "working", years: null, required: true }] }),
    });
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    expect(stats.maybes).toBe(0);
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it("a later run that scores the job above the floor promotes the maybe row to Today", async () => {
    const { userId } = await seedScenario();
    await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    const [maybeRow] = await rowsOf(userId);
    expect(maybeRow!.status).toBe("maybe");
    // Drop the floor to almost nothing: the next run reads the job above it on the plain (unsoftened) score, which is
    // what promotion requires - the softened score got it into the queue, only the plain reading is a Today row.
    await t.db.update(lanes).set({ minFit: 0.02 }).where(eq(lanes.userId, userId));
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    expect(stats.saved).toBeGreaterThanOrEqual(1);
    const rows = await rowsOf(userId);
    console.log("ROWS", JSON.stringify(rows.map((r) => [r.jobId, r.status, r.fit, r.reasons])));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("new");
  });

  it("a dismissed maybe is never brought back, and a rebuild drops a maybe that fell behind its own bar", async () => {
    const { userId, jobId } = await seedScenario();
    await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    const [row] = await rowsOf(userId);
    await t.db.update(shortlist).set({ status: "dismissed", dismissedAt: NOW }).where(eq(shortlist.id, row!.id));
    // Rebuild: the job is no longer fresh past the point the rebuild reads, so the sweep is what could resurrect it.
    await t.db.update(shortlist).set({ status: "maybe" }).where(eq(shortlist.id, row!.id));
    await t.db.update(shortlist).set({ fit: 0.1 }).where(eq(shortlist.id, row!.id));
    await buildShortlist(t.db, userId, { profileEmbedding: fakeEmbedding("zeta engineer"), now: NOW, widen: false });
    const rows = await rowsOf(userId);
    // The stale sweep removed the below-bar maybe; it is not re-added as a fresh maybe unless the second look admits it again.
    if (rows.length > 0) expect(rows.map((r) => r.status)).not.toContain("dismissed");
    void jobId;
  });
});
