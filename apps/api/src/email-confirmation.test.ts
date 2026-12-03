import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createFakeProvider, setProvider } from "@norinote/ai";
import { applications, eq } from "@norinote/db";
import { makeApi, seedApplication, seedJob, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());
afterEach(() => setProvider(null));

const tokenIn = (text: string) => decodeURIComponent(/token=([^\s&]+)/.exec(text)?.[1] ?? "");

describe("sending needs a confirmed email", () => {
  it("lets an unconfirmed account set up but refuses every send until the email is confirmed", async () => {
    const before = api.mails.length;
    const { cookie, user } = await api.signup("unconfirmed@example.com", undefined, undefined, { verified: false });
    const { job } = await seedJob(api.db, { company: "Confirm Co" });

    expect((await api.call("POST", "/api/applications", { cookie, body: { jobId: job.id } })).status).toBe(201);
    const send = await api.call("POST", "/api/applications", { cookie, body: { jobId: job.id, send: true } });
    expect(send.status).toBe(403);
    expect(send.json).toMatchObject({ error: "Confirm your email first" });

    const app = await seedApplication(api.db, user.id, (await seedJob(api.db, { company: "Prepared Co" })).job.id, { preparedAt: new Date() });
    expect((await api.call("POST", `/api/applications/${app.id}/approve`, { cookie, body: {} })).status).toBe(403);
    expect((await api.db.select().from(applications).where(eq(applications.id, app.id)))[0]?.approvedAt).toBeNull();
    expect((await api.call("POST", "/api/nori/batches", { cookie, body: { jobIds: [job.id] } })).status).toBe(403);
    expect((await api.call("PUT", "/api/nori/schedule", { cookie, body: { enabled: true } })).status).toBe(403);
    expect((await api.call("PUT", "/api/nori/schedule", { cookie, body: { time: "09:30" } })).status).toBe(200);
    expect(api.queuedOf("apply.run")).toHaveLength(0);

    setProvider(createFakeProvider({ chat: () => ({ reply: "On it.", actions: [{ kind: "apply_now", value: "5" }, { kind: "schedule_on", value: "09:00" }] }) }));
    const chat = await api.call("POST", "/api/nori/chat", { cookie, body: { message: "Send my jobs and turn the schedule on" } });
    expect(chat.json.reply.actions.map((a: { summary: string }) => a.summary)).toEqual([expect.stringMatching(/^Confirm your email first/), expect.stringMatching(/^Confirm your email first/)]);
    expect((await api.call("GET", "/api/nori/schedule", { cookie })).json.schedule.enabled).toBe(false);

    const mail = api.mails.slice(before).find((m) => m.to === "unconfirmed@example.com")!;
    expect((await api.call("POST", "/api/auth/verify-email", { body: { token: tokenIn(mail.text) } })).status).toBe(200);
    expect((await api.call("POST", `/api/applications/${app.id}/approve`, { cookie, body: {} })).status).toBe(200);
    expect((await api.call("PUT", "/api/nori/schedule", { cookie, body: { enabled: true } })).status).toBe(200);
  });
});
