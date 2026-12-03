import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, applications, companies, eq, inboxAddresses, jobs, outcomeEvents, profiles, shortlist, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { createApplication, markSent, transitionApplication } from "./store.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let seq = 0;
async function setup(shortlistStatus: "new" | "maybe" | null = null) {
  const [u] = await t.db.insert(users).values({ email: `cap${seq}@example.test`, passwordHash: "x" }).returning();
  const [c] = await t.db.insert(companies).values({ name: `Cap${seq} Inc`, atsType: "greenhouse", atsToken: `cap${seq}` }).returning();
  const [j] = await t.db.insert(jobs).values({ companyId: c!.id, atsType: "greenhouse", externalId: `e${seq}`, title: "Engineer", applyUrl: `https://job-boards.greenhouse.io/cap/jobs/${seq}`, dedupeKey: `cap${seq}` }).returning();
  const userId = u!.id, jobId = j!.id;
  if (shortlistStatus) await t.db.insert(shortlist).values({ userId, jobId, fit: 0.5, fitMap: [], reasons: [], status: shortlistStatus });
  seq++;
  return { userId, jobId, email: u!.email };
}

const eventsOf = async (userId: string) => {
  const rows = await t.db.select().from(outcomeEvents).where(eq(outcomeEvents.userId, userId));
  return rows.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
};

describe("pipeline event capture through transitionApplication", () => {
  it("records submitted, and a sent when the employer's own page confirmed the send", async () => {
    const { userId, jobId } = await setup();
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "applying", approvedAt: new Date() }).returning();
    const res = await transitionApplication(t.db, row!.id, "submitted", { from: "applying", data: { confirmed: true } });
    expect(res.ok).toBe(true);
    const evs = await eventsOf(userId);
    expect(evs.map((e) => e.kind)).toEqual(["submitted", "sent"]);
    expect(evs[0]!.data).toMatchObject({ from: "applying", by: "system" });
    expect(evs[0]!.applicationId).toBe(row!.id);
  });

  it("records only submitted for an unconfirmed send", async () => {
    const { userId, jobId } = await setup();
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, row!.id, "submitted", { from: "applying" });
    expect((await eventsOf(userId)).map((e) => e.kind)).toEqual(["submitted"]);
  });

  it("records the person's marked-as-sent word as submitted and sent", async () => {
    const { userId, jobId } = await setup();
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "needs_user" }).returning();
    const res = await markSent(t.db, row!.id);
    expect(res.ok).toBe(true);
    const evs = await eventsOf(userId);
    expect(evs.map((e) => e.kind)).toEqual(["submitted", "sent"]);
    expect(evs[0]!.data).toMatchObject({ by: "user", markedSent: true });
  });

  it("records a captcha or account wall with its receipt kind", async () => {
    const held = await setup();
    const [a] = await t.db.insert(applications).values({ userId: held.userId, jobId: held.jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, a!.id, "ready_to_finish", { from: "applying", receipt: { captchaHeld: true } });
    const wall = await setup();
    const [b] = await t.db.insert(applications).values({ userId: wall.userId, jobId: wall.jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, b!.id, "ready_to_finish", { from: "applying" });
    expect((await eventsOf(held.userId)).map((e) => e.data)).toEqual([{ captchaHeld: true }]);
    expect((await eventsOf(wall.userId)).map((e) => e.data)).toEqual([{}]);
  });

  it("records a person's cancel, and nothing for an ordinary failure", async () => {
    const { userId, jobId } = await setup();
    const [cancel] = await t.db.insert(applications).values({ userId, jobId, status: "prepared", preparedAt: new Date() }).returning();
    await transitionApplication(t.db, cancel!.id, "failed", { from: "prepared", by: "user", error: "Cancelled by you" });
    const { userId: u2, jobId: j2 } = await setup();
    const [broke] = await t.db.insert(applications).values({ userId: u2, jobId: j2, status: "preparing" }).returning();
    await transitionApplication(t.db, broke!.id, "failed", { from: "preparing", error: "the browser died" });
    const evs = await eventsOf(u2);
    expect(evs).toEqual([]);
    expect((await eventsOf(userId)).map((e) => e.kind)).toEqual(["cancelled"]);
  });

  it("records nothing for a dry run, a retry, or an ordinary parked state", async () => {
    const dry = await setup();
    const [dryRow] = await t.db.insert(applications).values({ userId: dry.userId, jobId: dry.jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, dryRow!.id, "prepared", { from: "applying", receipt: { dryRun: true }, data: { dryRun: true } });
    const park = await setup();
    const [parkRow] = await t.db.insert(applications).values({ userId: park.userId, jobId: park.jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, parkRow!.id, "needs_user", { from: "applying", error: "Question 3 needs an answer" });
    expect(await eventsOf(dry.userId)).toEqual([]);
    expect(await eventsOf(park.userId)).toEqual([]);
  });
});

describe("person action capture through createApplication", () => {
  it("records maybe_applied when the person applies to a maybe-queue row", async () => {
    const { userId, jobId } = await setup("maybe");
    const res = await createApplication(t.db, userId, jobId);
    expect(res.created).toBe(true);
    const evs = await eventsOf(userId);
    expect(evs.map((e) => e.kind)).toEqual(["maybe_applied"]);
    expect(evs[0]!.source).toBe("person");
  });

  it("records nothing for an Apply on a new row, and nothing for the autopilot", async () => {
    const fromNew = await setup("new");
    await createApplication(t.db, fromNew.userId, fromNew.jobId);
    expect(await eventsOf(fromNew.userId)).toEqual([]);

    const bySystem = await setup("maybe");
    await createApplication(t.db, bySystem.userId, bySystem.jobId, { by: "system" });
    expect(await eventsOf(bySystem.userId)).toEqual([]);
  });

  it("fires once: creating a second application for the same job returns the existing row and adds nothing", async () => {
    const { userId, jobId } = await setup("maybe");
    await createApplication(t.db, userId, jobId);
    t.db.update(shortlist).set({ status: "maybe" }).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId)));
    const again = await createApplication(t.db, userId, jobId);
    expect(again.created).toBe(false);
    expect((await eventsOf(userId)).map((e) => e.kind)).toEqual(["maybe_applied"]);
  });
});

// ---- reply keys stamped at submission (the header mapping, docs/outcomes.md) -----------------------------------------

describe("reply keys stamped at submission", () => {
  it("stamps the submitted-from address, the account email and the Nori inbox address", async () => {
    const { userId, jobId, email } = await setup();
    await t.db.insert(inboxAddresses).values({ userId, address: "nori-kx9m2v4q7r@inbox.example.test" });
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, row!.id, "submitted", { from: "applying" });
    const [after] = await t.db.select().from(applications).where(eq(applications.id, row!.id));
    expect(after!.replyAddresses.slice().sort()).toEqual([email.toLowerCase(), "nori-kx9m2v4q7r@inbox.example.test"]);
  });

  it("keeps the contact email exactly as submitted - a plus tag stays part of the key", async () => {
    const { userId, jobId } = await setup();
    await t.db.insert(profiles).values({ userId, contact: { email: "Ada.Formlit+gh7@Personal.test" } }).onConflictDoNothing();
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "applying", approvedAt: new Date() }).returning();
    await transitionApplication(t.db, row!.id, "submitted", { from: "applying" });
    const [after] = await t.db.select().from(applications).where(eq(applications.id, row!.id));
    expect(after!.replyAddresses).toContain("ada.formlit+gh7@personal.test");
    expect(after!.replyAddresses).not.toContain("ada.formlit@personal.test");
  });

  it("stamps nothing when the move is not a submission", async () => {
    const { userId, jobId } = await setup();
    await t.db.insert(inboxAddresses).values({ userId, address: `nori-${userId.slice(0, 8)}@inbox.example.test` });
    const [row] = await t.db.insert(applications).values({ userId, jobId, status: "prepared", preparedAt: new Date() }).returning();
    await transitionApplication(t.db, row!.id, "applying", { from: "prepared" });
    const [after] = await t.db.select().from(applications).where(eq(applications.id, row!.id));
    expect(after!.replyAddresses).toEqual([]);
  });
});
