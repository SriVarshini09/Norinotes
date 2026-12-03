import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applications, eq, jobs, resumes } from "@norinote/db";
import { makeApi, seedApplication, seedJob, seedShortlist, type Api } from "./testkit.js";

let api: Api;
beforeAll(async () => { api = await makeApi(); });
afterAll(() => api.close());

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
type Ledger = { kind: string; source: string; at: string; jobId: string | null; applicationId: string | null }[];
type Report = {
  windowDays: number;
  overall: { applications: number; settled: number; interviews: number; smallSample: boolean; responseRate: number | null };
  bySource: { key: string; applications: number }[];
  byRoleFamily: { key: string; applications: number }[];
  byEmphasis: { group: string; applications: number; interviewRate: number | null }[];
};

describe("GET /api/outcomes/events", () => {
  it("merges the ledger: person actions, pipeline events and mail outcomes, newest first", async () => {
    const u = await api.signup("conv-ledger@example.com");
    const { job } = await seedJob(api.db, { title: "Ledger Engineer" });
    await seedShortlist(api.db, u.user.id, job.id, 0.45, { status: "maybe" });
    await api.call("POST", `/api/shortlist/${job.id}/dismiss`, { cookie: u.cookie });
    const app = await seedApplication(api.db, u.user.id, job.id, { status: "submitted", submittedAt: ago(10) });
    await api.call("POST", `/api/applications/${app.id}/outcomes`, { cookie: u.cookie, body: { kind: "interview" } });

    const events = (await api.call("GET", "/api/outcomes/events", { cookie: u.cookie })).json as Ledger;
    expect(events.map((e) => `${e.source}:${e.kind}`)).toEqual(["mail:interview", "person:maybe_skipped"]);
    expect(events[1]!.jobId).toBe(job.id);
    expect(events[1]!.applicationId).toBeNull();
    expect(events[0]!.applicationId).toBe(app.id);
  });
});

describe("GET /api/outcomes/conversion", () => {
  it("returns the window, per-source, per-family and per-emphasis segments with counts", async () => {
    const u = await api.signup("conv-segments@example.com");
    const mk = async (system: "greenhouse" | "lever", withLoop: boolean, withInterview: boolean) => {
      const { job } = await seedJob(api.db, { title: "Software Engineer" });
      await api.db.update(jobs).set({ atsType: system }).where(eq(jobs.id, job.id));
      const app = await seedApplication(api.db, u.user.id, job.id, { status: "submitted", submittedAt: ago(40) });
      if (withLoop) {
        const [res] = await api.db.insert(resumes).values({
          applicationId: app.id, content: {}, pages: 1,
          atsChecks: { tailoring: { renderLoop: { rounds: [], stopReason: "below-target", added: ["Emphasis"] } } },
        }).returning();
        await api.db.update(applications).set({ resumeId: res!.id }).where(eq(applications.id, app.id));
      }
      if (withInterview) await api.call("POST", `/api/applications/${app.id}/outcomes`, { cookie: u.cookie, body: { kind: "interview" } });
    };
    await mk("greenhouse", true, true);
    await mk("greenhouse", true, true);
    await mk("greenhouse", false, false);
    await mk("lever", false, false);

    const report = (await api.call("GET", "/api/outcomes/conversion?days=90", { cookie: u.cookie })).json as Report;
    expect(report.windowDays).toBe(90);
    // Under 5 settled applications the rates are counts only.
    expect(report.overall).toMatchObject({ applications: 4, settled: 4, interviews: 2, smallSample: true, responseRate: null });
    expect(report.bySource.map((s) => `${s.key}:${s.applications}`).sort()).toEqual(["greenhouse:3", "lever:1"]);
    expect(report.byRoleFamily.map((s) => s.key)).toEqual(["software_engineering"]);
    expect(report.byEmphasis.map((e) => `${e.group}:${e.applications}`)).toEqual(["kept:2", "measured:0", "off:2"]);
  });

  it("attaches posteriors: prior-gated at k=0, own data lifting the estimate at k>=1", async () => {
    const withoutReply = await api.signup("conv-posterior@example.com");
    const withReply = await api.signup("conv-posterior2@example.com");
    const settledApp = async (who: { user: { id: string }; cookie: string }, kind: "rejection" | "interview") => {
      const { job } = await seedJob(api.db, { title: "Posterior Engineer" });
      const app = await seedApplication(api.db, who.user.id, job.id, { status: "submitted", submittedAt: ago(40) });
      await api.call("POST", `/api/applications/${app.id}/outcomes`, { cookie: who.cookie, body: { kind } });
      return app;
    };
    await settledApp(withoutReply, "rejection");
    await settledApp(withReply, "interview");

    type Post = { k: number; interviews: number; prior: string; mean: number; interval: [number, number]; gate: string };
    const read = async (cookie: string) => ((await api.call("GET", "/api/outcomes/conversion", { cookie })).json as {
      overall: Report["overall"] & { posterior?: Post };
    }).overall.posterior!;
    const no = await read(withoutReply.cookie);
    const yes = await read(withReply.cookie);
    for (const p of [no, yes]) {
      expect(p.k).toBe(1);
      expect(["cold-start", "pooled"]).toContain(p.prior);
      expect(p.gate).toBe("provisional");
      expect(p.interval[0]!).toBeLessThanOrEqual(p.mean);
      expect(p.mean).toBeLessThanOrEqual(p.interval[1]!);
    }
    expect(no.interviews).toBe(0);
    expect(yes.interviews).toBe(1);
    // The person's own outcome moves their posterior: an interview lifts it above a rejection at the same k.
    expect(yes.mean).toBeGreaterThan(no.mean);

    // A person with no outcomes at all gets exactly the prior, labelled as one.
    const empty = await api.signup("conv-empty@example.com");
    type EmptyReport = { overall: { posterior?: { k: number; gate: string } } };
    const emptyReport = (await api.call("GET", "/api/outcomes/conversion", { cookie: empty.cookie })).json as EmptyReport;
    expect(emptyReport.overall.posterior).toMatchObject({ k: 0, gate: "prior" });
  });

  it("rejects an off-list window and needs a session", async () => {
    const u = await api.signup("conv-params@example.com");
    expect((await api.call("GET", "/api/outcomes/conversion", { cookie: u.cookie })).status).toBe(200);
    expect((await api.call("GET", "/api/outcomes/conversion?days=45", { cookie: u.cookie })).status).toBe(500);
    expect((await api.call("GET", "/api/outcomes/conversion")).status).toBe(401);
    expect((await api.call("GET", "/api/outcomes/events")).status).toBe(401);
  });
});
