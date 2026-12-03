import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, outcomeEvents } from "@norinote/db";
import { makeApi, seedJob, seedShortlist, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

const byUser = (userId: string) => eq(outcomeEvents.userId, userId);

describe("the outcome ledger captures person actions through the API", () => {
  it("records maybe_skipped for a Skip on a maybe row, dismissed for a new row", async () => {
    const u = await api.signup("ledger-maybe@example.com");
    const { job: maybe } = await seedJob(api.db, { title: "Maybe Engineer" });
    const { job: plain } = await seedJob(api.db, { title: "Plain Engineer" });
    await seedShortlist(api.db, u.user.id, maybe.id, 0.4, { status: "maybe" });
    await seedShortlist(api.db, u.user.id, plain.id, 0.7);

    expect((await api.call("POST", `/api/shortlist/${maybe.id}/dismiss`, { cookie: u.cookie })).status).toBe(200);
    expect((await api.call("POST", `/api/shortlist/${plain.id}/dismiss`, { cookie: u.cookie })).status).toBe(200);

    const rows = await api.db.select().from(outcomeEvents).where(byUser(u.user.id));
    const kinds = rows.map((r) => r.kind).sort();
    expect(kinds).toEqual(["dismissed", "maybe_skipped"]);
    expect(rows.every((r) => r.source === "person" && r.applicationId === null)).toBe(true);
  });

  it("records maybe_applied when the person applies to a maybe row, with the application attached", async () => {
    const u = await api.signup("ledger-apply@example.com");
    const { job } = await seedJob(api.db, { title: "Maybe Apply Engineer" });
    await seedShortlist(api.db, u.user.id, job.id, 0.45, { status: "maybe" });

    const res = await api.call("POST", "/api/applications", { cookie: u.cookie, body: { jobId: job.id } });
    expect(res.status).toBe(201);
    const rows = await api.db.select().from(outcomeEvents).where(byUser(u.user.id));
    expect(rows.map((r) => r.kind)).toEqual(["maybe_applied"]);
    expect(rows[0]!.applicationId).toBe((res.json as { id: string }).id);
  });

  it("records nothing for an Apply on a job that was never in the maybe queue", async () => {
    const u = await api.signup("ledger-plain@example.com");
    const { job } = await seedJob(api.db, { title: "Plain Apply Engineer" });
    await seedShortlist(api.db, u.user.id, job.id, 0.8);

    const res = await api.call("POST", "/api/applications", { cookie: u.cookie, body: { jobId: job.id } });
    expect(res.status).toBe(201);
    expect((await api.db.select().from(outcomeEvents).where(byUser(u.user.id))).length).toBe(0);
  });
});
