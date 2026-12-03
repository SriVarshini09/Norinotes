/**
 * Employer replies arriving by the person's own mail filter (docs/outcomes.md): Gmail-style forwarding preserves the
 * employer as sender and the person's own mailbox as the To, while the envelope recipient is the Nori address. The
 * header mapping (applications.replyAddresses against the message's recipient headers) links what sender evidence left
 * tied; the trust rule is unchanged, so unevidenced mail never becomes an outcome.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inboxMessages, outcomes, profiles, users, applications, companies, jobs } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { assignInboxAddress, linkApplication, parseMime, reprocessMessage, storeInbound, type AppCandidate } from "./index.js";
import { mime } from "./fixtures.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(() => t.close());

let n = 0;

async function seedUser(): Promise<{ userId: string; address: string }> {
  const [u] = await t.db.insert(users).values({ email: `r${n++}@example.test`, passwordHash: "x" }).returning();
  await t.db.insert(profiles).values({ userId: u!.id });
  return { userId: u!.id, address: await assignInboxAddress(t.db, u!.id, "inbox.example.test") };
}

async function seedApp(userId: string, o: { company: string; domain: string; ats?: "greenhouse" | "workday"; keys?: string[]; status?: "submitted" | "prepared" }): Promise<string> {
  const [c] = await t.db.insert(companies).values({ atsType: o.ats ?? "greenhouse", atsToken: `repl-${n++}`, name: o.company, domain: o.domain }).returning();
  const [j] = await t.db.insert(jobs).values({
    companyId: c!.id, atsType: o.ats ?? "greenhouse", externalId: `rext${n}`, title: "Staff Engineer", location: "Remote", remote: true,
    descriptionText: "", applyUrl: `https://boards.greenhouse.io/repl/jobs/${n}`, dedupeKey: `repl-${n++}`,
  }).returning();
  const [a] = await t.db.insert(applications).values({ userId, jobId: j!.id, status: o.status ?? "submitted", replyAddresses: o.keys ?? [] }).returning();
  return a!.id;
}

/** A forward as Gmail's filter sends it: the employer stays the sender, the person's mailbox is the To, ours is only the envelope. */
function forward(o: { personTo: string; from: string; name?: string; subject: string; id: string; body: string }): string {
  return mime([
    `From: ${o.name ? `${o.name} <${o.from}>` : o.from}`,
    `To: <${o.personTo}>`,
    `Subject: ${o.subject}`,
    `Message-ID: <${o.id}>`,
    "Date: Mon, 02 Nov 2026 09:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ], o.body);
}

/** `storeInbound` as the webhook does it: the raw MIME of the forward, our address as the envelope recipient. */
async function storedForward(raw: string, address: string) {
  const email = await parseMime(raw, { envelopeTo: [address] });
  const res = await storeInbound(t.db, email);
  if (!res.stored) throw new Error(`fixture did not store: ${res.reason}`);
  return res;
}

const outcomeRows = (applicationId: string) => t.db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId));

describe("employer replies by forwarding", () => {
  it("records a rejection forwarded by the filter, mapped and trusted from the preserved headers", async () => {
    const { address, userId } = await seedUser();
    const app = await seedApp(userId, { company: "Acme Robotics", domain: "acmerobotics.com", keys: ["ada+acme@personal.test", "ada@personal.test", address] });
    const res = await storedForward(forward({
      personTo: "ada+acme@personal.test", from: "recruiting@acmerobotics.com", name: "Acme Robotics",
      subject: "Your application to Acme Robotics", id: "repl-reject-1@acmerobotics.com",
      body: "Hi Ada,\n\nThank you for your interest in the Staff Engineer role. Unfortunately we have decided not to move forward at this time.\n",
    }), address);
    expect(res).toMatchObject({ kind: "rejection", outcome: "rejection", applicationId: app });
    const rows = await outcomeRows(app);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "rejection", source: "inbox", messageId: res.messageId });
    const [row] = await t.db.select().from(inboxMessages).where(eq(inboxMessages.userId, userId));
    expect(((row?.meta ?? {}) as { recipients?: string[] }).recipients).toEqual([address, "ada+acme@personal.test"]);
  });

  it("keeps meta.recipients across a reprocess, so the mapping works on the worker pass too", async () => {
    const { address, userId } = await seedUser();
    await seedApp(userId, { company: "Globex Corp", domain: "globex.com", keys: ["ada@personal.test"] });
    const res = await storedForward(forward({
      personTo: "ada@personal.test", from: "careers@globex.com", name: "Globex",
      subject: "Scheduling a call", id: "repl-interview-2@globex.com",
      body: "Hi Ada,\n\nWe would like to schedule a call this week to talk about your application.\n",
    }), address);
    expect(res).toMatchObject({ stored: true, outcome: "interview" });
    await reprocessMessage(t.db, res.messageId);
    const [row] = await t.db.select().from(inboxMessages).where(eq(inboxMessages.userId, userId));
    expect(((row?.meta ?? {}) as { recipients?: string[] }).recipients).toEqual([address, "ada@personal.test"]);
  });

  it("records both reply-to faces (no-reply and careers at the company's domain) under the same trust rule", async () => {
    const { address, userId } = await seedUser();
    const app = await seedApp(userId, { company: "Initech", domain: "initech.com", keys: ["ada@personal.test"] });
    const first = await storedForward(forward({
      personTo: "ada@personal.test", from: "no-reply@initech.com", subject: "Update on your application", id: "repl-nr-3@initech.com",
      body: "Unfortunately we will not be moving forward with your application.\n",
    }), address);
    const second = await storedForward(forward({
      personTo: "ada@personal.test", from: "careers@initech.com", subject: "Offer", id: "repl-offer-3@initech.com",
      body: "We are pleased to offer you the position.\n",
    }), address);
    expect(first).toMatchObject({ outcome: "rejection" });
    expect(second).toMatchObject({ outcome: "offer" });
    expect((await outcomeRows(app)).map((r) => r.kind).sort()).toEqual(["offer", "rejection"]);
  });

  it("a duplicate Message-ID forwarded twice stores once and records once", async () => {
    const { address, userId } = await seedUser();
    const app = await seedApp(userId, { company: "Acme Robotics", domain: "acmerobotics.com", keys: ["ada@personal.test"] });
    const raw = forward({
      personTo: "ada@personal.test", from: "recruiting@acmerobotics.com", subject: "Decision", id: "repl-dup-4@acmerobotics.com",
      body: "Unfortunately we have decided not to move forward with your application.\n",
    });
    expect(await storedForward(raw, address)).toMatchObject({ duplicate: false, outcome: "rejection" });
    expect(await storedForward(raw, address)).toMatchObject({ duplicate: true, outcome: null });
    expect((await outcomeRows(app))).toHaveLength(1);
    const messages = await t.db.select().from(inboxMessages).where(eq(inboxMessages.userId, userId));
    expect(messages).toHaveLength(1);
  });

  it("the recipient keys break the tie between two applications at one company the sender evidence leaves level", async () => {
    const cand = (o: Partial<AppCandidate>): AppCandidate => ({
      id: `repl-c${n++}`, status: "submitted", companyName: "Acme", companyDomain: null, atsType: "greenhouse", atsToken: "acme",
      title: "Engineer", applyUrl: "https://boards.greenhouse.io/acme/jobs/1", externalId: "1", updatedAt: new Date("2026-10-01"), ...o,
    });
    const older = cand({ title: "Backend Engineer", updatedAt: new Date("2026-10-01"), replyAddresses: ["ada+be@personal.test"] });
    const newer = cand({ title: "Platform Engineer", updatedAt: new Date("2026-11-01"), replyAddresses: ["ada+plat@personal.test"] });
    const mail = { from: "recruiting@acme.com", fromName: "Acme", subject: "Decision on your application", text: "We will not be moving forward.", to: ["ada+plat@personal.test"] };
    expect(linkApplication([older, newer], mail, "rejection").app!.id).toBe(newer.id);
    expect(linkApplication([older, newer], { ...mail, to: ["ada+be@personal.test"] }, "rejection").app!.id).toBe(older.id);
  });

  it("a forwarded rejection from a sender we cannot vouch for stays unclassified (never invented)", async () => {
    const { address, userId } = await seedUser();
    const app = await seedApp(userId, { company: "Umbrella", domain: "umbrella.com", keys: ["ada@personal.test"] });
    const res = await storedForward(forward({
      personTo: "ada@personal.test", from: "alerts@strangers.example", subject: "Re: your application to Umbrella", id: "repl-str-5@strangers.example",
      body: "Unfortunately we decided not to move forward with your application.\n",
    }), address);
    // Mapped (the person's own address says who this is for) but never trusted: the outcome waits for evidence.
    expect(res).toMatchObject({ stored: true, outcome: null, applicationId: app });
    expect(await outcomeRows(app)).toHaveLength(0);
  });

  it("mail that arrives before the send is not an outcome", async () => {
    const { address, userId } = await seedUser();
    const app = await seedApp(userId, { company: "Early Co", domain: "earlyco.com", status: "prepared", keys: ["ada@personal.test"] });
    const res = await storedForward(forward({
      personTo: "ada@personal.test", from: "recruiting@earlyco.com", subject: "Rejection", id: "repl-early-6@earlyco.com",
      body: "Unfortunately we have decided not to move forward.\n",
    }), address);
    expect(res).toMatchObject({ stored: true, outcome: null, applicationId: app });
    expect(await outcomeRows(app)).toHaveLength(0);
  });
});
