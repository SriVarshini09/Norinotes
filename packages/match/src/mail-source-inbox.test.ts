/**
 * The owned-inbox MailSource provider (docs/outcomes.md): employer replies forwarded to the person's Norinote address,
 * mapped to applications by headers. The provider yields; `syncMailSignals` writes, with the seam's own idempotency.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, outcomes, profiles, users } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { applications, companies, jobs } from "@norinote/db";
import { assignInboxAddress, parseMime, storeInbound } from "@norinote/inbox";
import { ownedInboxMailSource, syncInboxOutcomes, syncMailSignals } from "./index.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let n = 0;

async function seedPerson(): Promise<{ userId: string; address: string }> {
  const [u] = await t.db.insert(users).values({ email: `inbox${n}@example.test`, passwordHash: "x" }).returning();
  await t.db.insert(profiles).values({ userId: u!.id });
  const address = await assignInboxAddress(t.db, u!.id, "inbox.example.test");
  return { userId: u!.id, address };
}

async function seedApp(base: { userId: string; address: string }, o: { name: string; domain: string; ats: "greenhouse" | "workday"; keys?: string[]; status?: "submitted" | "prepared" }): Promise<string> {
  const [c] = await t.db.insert(companies).values({ atsType: o.ats, atsToken: `inbox-${n}`, name: o.name, domain: o.domain }).returning();
  const [j] = await t.db.insert(jobs).values({
    companyId: c!.id, atsType: o.ats, externalId: `i${n}`, title: "Data Engineer", applyUrl: `https://job-boards.${o.ats}.io/inbox/jobs/${n}`, dedupeKey: `inbox-${n++}`,
  }).returning();
  const [a] = await t.db.insert(applications).values({
    userId: base.userId, jobId: j!.id, status: o.status ?? "submitted", submittedAt: o.status === "prepared" ? null : new Date(),
    replyAddresses: [...(o.keys ?? []), base.address],
  }).returning();
  return a!.id;
}

/** Stores an employer reply forwarded by the person's filter: envelope to the Nori inbox, the person's address in the To. */
async function storeForward(address: string, o: { from: string; name?: string; to: string; subject: string; id: string; body: string }) {
  const lines = [
    `From: ${o.name ? `${o.name} <${o.from}>` : o.from}`,
    `To: <${o.to}>`,
    `Subject: ${o.subject}`,
    `Message-ID: <${o.id}>`,
    "Date: Wed, 04 Nov 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ];
  const raw = `${lines.join("\r\n")}\r\n\r\n${o.body}`.replace(/\r?\n/g, "\r\n");
  return storeInbound(t.db as never, await parseMime(raw, { envelopeTo: [address] }));
}

const outcomeRows = (applicationId: string) => t.db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId));

describe("ownedInboxMailSource", () => {
  it("delivers a signal the send's timing held back: mail for a prepared application records once it is submitted", async () => {
    const person = await seedPerson();
    const app = await seedApp(person, { name: "Acme Robotics", domain: "acmerobotics.com", ats: "greenhouse", keys: ["ada@personal.test"], status: "prepared" });
    const arrival = await storeForward(person.address, {
      from: "recruiting@acmerobotics.com", name: "Acme Robotics", to: "ada@personal.test", subject: "Update",
      id: "inbox-timing-1@acmerobotics.com", body: "Unfortunately we will not be moving forward with your application.\n",
    });
    // Stored, linked, trusted - but no send happened yet, so nothing is recorded.
    expect(arrival).toMatchObject({ applicationId: app, outcome: null });
    expect(await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId))).toMatchObject({ recorded: 0, skipped: 1 });

    await t.db.update(applications).set({ status: "submitted", submittedAt: new Date() }).where(eq(applications.id, app));
    const res = await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId));
    expect(res).toMatchObject({ recorded: 1, skipped: 0 });
    expect((await outcomeRows(app)).map((r) => r.kind)).toEqual(["rejection"]);
    expect(await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId))).toMatchObject({ recorded: 0, skipped: 1 });
  });

  it("records nothing from an untrusted sender, however the message addresses the person", async () => {
    const person = await seedPerson();
    const app = await seedApp(person, { name: "Umbrella Inc", domain: "umbrella.com", ats: "greenhouse", keys: ["ada@personal.test"] });
    await storeForward(person.address, {
      from: "alerts@strangers.example", to: "ada@personal.test", subject: "Too good to be true",
      id: "inbox-trust-2@strangers.example", body: "We regret to inform you that your application was not selected. Or maybe it was!",
    });
    expect(await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId))).toMatchObject({ recorded: 0, skipped: 0 });
    expect(await outcomeRows(app)).toHaveLength(0);
  });

  it("leaves a kind the person removed alone, like any other writer of outcomes", async () => {
    const person = await seedPerson();
    const app = await seedApp(person, { name: "Hooli Inc", domain: "hooli.com", ats: "greenhouse", keys: ["ada@personal.test"] });
    const first = await storeForward(person.address, {
      from: "recruiting@hooli.com", name: "Hooli", to: "ada@personal.test", subject: "Update",
      id: "inbox-removed-3@hooli.com", body: "Unfortunately we will not be moving forward with your application.\n",
    });
    expect(first).toMatchObject({ outcome: "rejection" });
    expect((await outcomeRows(app)).map((r) => r.kind)).toEqual(["rejection"]);
    // The person corrects it: the row soft-deletes, and no later sync brings the kind back from the same message.
    await t.db.update(outcomes).set({ deletedAt: new Date() }).where(eq(outcomes.applicationId, app));
    const res = await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId));
    expect(res).toMatchObject({ recorded: 0, skipped: 1 });
    expect((await outcomeRows(app)).every((r) => r.deletedAt !== null)).toBe(true);
  });

  it("adds nothing next to what the inbox's own path already recorded, and a linked message keeps its message id", async () => {
    const person = await seedPerson();
    const app = await seedApp(person, { name: "Initech Inc", domain: "initech.com", ats: "greenhouse", keys: ["ada@personal.test"] });
    const arrival = await storeForward(person.address, {
      from: "recruiting@initech.com", name: "Initech", to: "ada@personal.test", subject: "Interview",
      id: "inbox-linked-4@initech.com", body: "We would like to schedule a call to talk about next steps.\n",
    });
    expect(arrival).toMatchObject({ outcome: "interview", applicationId: app });
    await syncInboxOutcomes(t.db as never, { userId: person.userId });
    const res = await syncMailSignals(t.db, person.userId, ownedInboxMailSource(t.db, person.userId));
    expect(res).toMatchObject({ recorded: 0, skipped: 1 });
    expect((await outcomeRows(app))).toHaveLength(1);
    // The row carries the message id: the inbox's own writer reached it first, with full provenance.
    expect((await outcomeRows(app))[0]!.messageId).not.toBeNull();
  });
});
