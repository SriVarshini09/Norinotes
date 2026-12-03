import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, applications, companies, eq, jobs, outcomes, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { fixtureMailSource, noMailSource, syncMailSignals } from "./mail-source.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let seq = 0;
async function seedSubmitted(submitted = true) {
  const [u] = await t.db.insert(users).values({ email: `mail${seq}@example.test`, passwordHash: "x" }).returning();
  const [c] = await t.db.insert(companies).values({ name: `Mail${seq} Inc`, atsType: "greenhouse", atsToken: `mail${seq}` }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `e${seq}`, title: "Engineer", applyUrl: `https://job-boards.greenhouse.io/mail/jobs/${seq}`, dedupeKey: `mail${seq}` }).returning();
  const [a] = await t.db.insert(applications).values({
    userId: u!.id, jobId: j!.id, status: submitted ? "submitted" : "prepared",
    ...(submitted ? { submittedAt: new Date("2026-12-01T09:00:00Z"), approvedAt: new Date() } : {}),
  }).returning();
  seq++;
  return { userId: u!.id, jobId: j!.id, applicationId: a!.id };
}

const signalsOf = (userId: string, applicationId: string) => [
  { userId, applicationId, kind: "reply" as const, at: new Date("2026-12-02T10:00:00Z") },
  { userId, applicationId, kind: "interview" as const, at: new Date("2026-12-05T10:00:00Z") },
];

describe("syncMailSignals with the fixture provider", () => {
  it("records submitted applications' signals as outcomes", async () => {
    const { userId, applicationId } = await seedSubmitted();
    const res = await syncMailSignals(t.db, userId, fixtureMailSource(signalsOf(userId, applicationId)));
    expect(res).toEqual({ recorded: 2, skipped: 0 });
    const rows = await t.db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId));
    expect(rows.map((r) => r.kind).sort()).toEqual(["interview", "reply"]);
    expect(rows.every((r) => r.source === "inbox")).toBe(true);
  });

  it("is idempotent: a second sync of the same signals records nothing", async () => {
    const { userId, applicationId } = await seedSubmitted();
    const source = fixtureMailSource(signalsOf(userId, applicationId));
    await syncMailSignals(t.db, userId, source);
    expect(await syncMailSignals(t.db, userId, source)).toEqual({ recorded: 0, skipped: 2 });
    expect((await t.db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId))).length).toBe(2);
  });

  it("keeps the first of a kind when a later signal repeats it", async () => {
    const { userId, applicationId } = await seedSubmitted();
    const source = fixtureMailSource([...signalsOf(userId, applicationId), { userId, applicationId, kind: "reply", at: new Date("2026-12-09T10:00:00Z") }]);
    await syncMailSignals(t.db, userId, source);
    const rows = await t.db.select().from(outcomes).where(and(eq(outcomes.applicationId, applicationId), eq(outcomes.kind, "reply")));
    expect(rows.length).toBe(1);
    expect(rows[0]!.at.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });

  it("skips signals for applications that were never submitted, and for other users' applications", async () => {
    const prepared = await seedSubmitted(false);
    const submitted = await seedSubmitted();
    const signals = [
      // Pointed at a prepared application: not an outcome (no send happened).
      { userId: prepared.userId, applicationId: prepared.applicationId, kind: "reply" as const, at: new Date() },
      // Someone else's application id, delivered to this user: not theirs.
      { userId: submitted.userId, applicationId: prepared.applicationId, kind: "reply" as const, at: new Date() },
      { userId: submitted.userId, applicationId: submitted.applicationId, kind: "offer" as const, at: new Date() },
    ];
    const res = await syncMailSignals(t.db, submitted.userId, fixtureMailSource(signals));
    expect(res).toEqual({ recorded: 1, skipped: 1 });
  });
});

describe("the none provider", () => {
  it("records nothing and reports it", async () => {
    const { userId, applicationId } = await seedSubmitted();
    expect(await syncMailSignals(t.db, userId, noMailSource())).toEqual({ recorded: 0, skipped: 0 });
    expect(await t.db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId))).toEqual([]);
  });
});
