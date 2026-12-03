import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, companies, eq, jobs, outcomeEvents, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { listApplicationEvents, personActionForShortlistChange, pipelineEventsForTransition, recordOutcomeEvent } from "./outcome-events.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let seq = 0;
async function seed(): Promise<{ userId: string; jobId: string }> {
  const [u] = await t.db.insert(users).values({ email: `ev${seq}@example.test`, passwordHash: "x" }).returning();
  const [c] = await t.db.insert(companies).values({ name: `Ev${seq} Inc`, atsType: "greenhouse", atsToken: `ev${seq}` }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `e${seq}`, title: "Engineer", applyUrl: `https://job-boards.greenhouse.io/ev/jobs/${seq}`, dedupeKey: `ev${seq}` }).returning();
  seq++;
  return { userId: u!.id, jobId: j!.id };
}

/** Which pipeline events a transition produces, as a compact string. */
const kindsFor = (args: Parameters<typeof pipelineEventsForTransition>[0]) => pipelineEventsForTransition(args).map((e) => e.kind).join(",");

describe("pipelineEventsForTransition", () => {
  it("records submitted, and sent only when the send is trusted to have reached the employer", () => {
    expect(kindsFor({ from: "applying", to: "submitted", data: { confirmed: true } })).toBe("submitted,sent");
    expect(kindsFor({ from: "awaiting_code", to: "submitted" })).toBe("submitted");
    expect(kindsFor({ from: "needs_user", to: "submitted", by: "user", data: { markedSent: true } })).toBe("submitted,sent");
    expect(kindsFor({ from: "needs_user", to: "submitted", by: "user", receipt: { markedSent: true } })).toBe("submitted,sent");
    expect(kindsFor({ from: "applying", to: "prepared", data: { dryRun: true } })).toBe("");
    expect(kindsFor({ from: "queued", to: "preparing" })).toBe("");
    expect(kindsFor({ from: "preparing", to: "failed", error: "something broke" })).toBe("");
  });

  it("records the captcha wall and the person's cancel, and nothing for ordinary failures", () => {
    expect(kindsFor({ from: "applying", to: "ready_to_finish", receipt: { captchaHeld: true } })).toBe("captcha_needs_you");
    expect(kindsFor({ from: "applying", to: "ready_to_finish" })).toBe("captcha_needs_you");
    expect(kindsFor({ from: "prepared", to: "failed", by: "user", error: "Cancelled by you" })).toBe("cancelled");
    expect(kindsFor({ from: "prepared", to: "failed", error: "This job has closed" })).toBe("");
  });

  it("carries the transition detail in the event data", () => {
    const [submitted, sent] = pipelineEventsForTransition({ from: "applying", to: "submitted", by: "system", data: { confirmed: true } });
    expect(submitted!.data).toEqual({ from: "applying", by: "system" });
    expect(sent!.data).toEqual({ by: "system" });
    const [marked] = pipelineEventsForTransition({ from: "needs_user", to: "submitted", by: "user", data: { markedSent: true } });
    expect(marked!.data).toEqual({ from: "needs_user", by: "user", markedSent: true });
  });
});

describe("personActionForShortlistChange", () => {
  it("names an Apply or Skip on a maybe, a plain dismissal of a new row, and nothing else", () => {
    expect(personActionForShortlistChange("maybe", "applied")).toBe("maybe_applied");
    expect(personActionForShortlistChange("maybe", "dismissed")).toBe("maybe_skipped");
    expect(personActionForShortlistChange("new", "dismissed")).toBe("dismissed");
    expect(personActionForShortlistChange("applied", "dismissed")).toBeNull();
    expect(personActionForShortlistChange("new", "applied")).toBeNull();
    expect(personActionForShortlistChange("dismissed", "dismissed")).toBeNull();
  });
});

describe("recordOutcomeEvent and listApplicationEvents", () => {
  it("appends person and pipeline rows and lists one application's newest first", async () => {
    const { userId, jobId } = await seed();
    await recordOutcomeEvent(t.db, { userId, jobId, kind: "maybe_applied", at: new Date("2026-12-01T10:00:00Z"), source: "person", data: { shortlistId: "s1" } });
    await recordOutcomeEvent(t.db, { userId, jobId, kind: "submitted", at: new Date("2026-12-02T10:00:00Z"), source: "pipeline", data: { from: "applying" } });
    await recordOutcomeEvent(t.db, { userId, jobId, kind: "sent", at: new Date("2026-12-02T10:00:01Z"), source: "pipeline" });

    const rows = await t.db.select().from(outcomeEvents).where(eq(outcomeEvents.userId, userId));
    expect(rows.map((r) => r.kind)).toEqual(["maybe_applied", "submitted", "sent"]);
    expect(rows[0]!.data).toEqual({ shortlistId: "s1" });
    expect(rows[2]!.data).toEqual({});

    const [app] = await t.db.insert(applications).values({ userId, jobId, status: "submitted", submittedAt: new Date("2026-12-02T09:00:00Z"), approvedAt: new Date() }).returning();
    await recordOutcomeEvent(t.db, { userId, jobId, applicationId: app!.id, kind: "captcha_needs_you", at: new Date("2026-12-02T08:00:00Z"), source: "pipeline" });
    const listed = await listApplicationEvents(t.db, app!.id);
    expect(listed.map((r) => r.kind)).toEqual(["captcha_needs_you"]);
    expect((await listApplicationEvents(t.db, app!.id)).length).toBe(1);
  });

  it("stores only ids, kinds, times and small data - no personal content", async () => {
    const { userId, jobId } = await seed();
    await recordOutcomeEvent(t.db, { userId, jobId, kind: "maybe_skipped", at: new Date("2026-12-03T00:00:00Z"), source: "person", data: { reason: "too_senior" } });
    const [row] = await t.db.select().from(outcomeEvents).where(eq(outcomeEvents.userId, userId));
    expect(Object.keys(row!).sort()).toEqual(["applicationId", "at", "createdAt", "data", "id", "jobId", "kind", "source", "userId"]);
  });
});
