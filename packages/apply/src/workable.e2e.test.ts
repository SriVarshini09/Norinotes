/**
 * Workable's application form, replayed locally (packages/apply/src/fixtures/forms/workable-*.html, see
 * scripts/eval/apply-fixtures.mts).
 *
 * The form is one client-rendered page (no per-tenant layout to map): First/Last/Email/Phone, an optional address block
 * some boards ask, the resume upload, and the employer's own questions — factual ones (years with a skill, salary) and
 * story ones. Three boards cover the shapes: an address block with factual custom questions, a salary question, and a
 * story question with a required LinkedIn field. Submit is stubbed by the local server; nothing leaves the machine.
 * Skipped when Chromium is not installed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBrowserPool, workableDriver, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFormServer, type FormServer } from "./test-helpers.js";

const run = chromiumInstalled();
const TIMEOUT = 90_000;

describe.skipIf(!run)("Workable boards, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FormServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-workable-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    server = await startFormServer();
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const saved = process.env.ALLOW_REAL_SUBMIT;
  beforeEach(() => { delete process.env.ALLOW_REAL_SUBMIT; });
  afterEach(() => { if (saved === undefined) delete process.env.ALLOW_REAL_SUBMIT; else process.env.ALLOW_REAL_SUBMIT = saved; });

  function ctxFor(id: string, answers: Record<string, string>, over: Partial<DriverContext> = {}) {
    const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
    const ctx: DriverContext = {
      applicationId: id, applyUrl: `${server.origin}/forms/${id}.html`,
      profile: {
        fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "test.applicant@norinote.test", phone: "+1 415 555 0134",
        linkedin: "https://www.linkedin.com/in/test-applicant-norinote", location: "San Francisco, CA", country: "US",
        workAuth: { authorizedUS: true, needsSponsorship: false }, eeo: {},
      },
      resumePdfPath: resumePath, answers, dryRun: true,
      onEvent: (step, message, data) => { events.push({ step, message, data }); },
      recordSubmitClick: async () => { throw new Error("a dry run never submits"); },
      ...over,
    };
    return { ctx, events };
  }
  const by = (fill: Awaited<ReturnType<typeof workableDriver.fill>>, re: RegExp) => fill.fields.find((f) => re.test(f.label));

  it("Berry Street (minimal): the contact fields and the resume upload, nothing else", async () => {
    const { ctx, events } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" });
    const fill = (await pool.run("wk-berry", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.error)).toBe("filled");
    expect(by(fill, /^first name/i)?.value).toBe("Test");
    expect(by(fill, /^last name/i)?.value).toBe("Applicant");
    expect(by(fill, /^email/i)?.value).toBe("test.applicant@norinote.test");
    expect(fill.files).toEqual([{ label: "Resume/CV", path: resumePath }]);
    // The optional phone gets the profile's number; the summary stays empty (the profile has none).
    expect(by(fill, /^phone$/i)?.value).toBe("+1 415 555 0134");
    expect(by(fill, /summary/i)).toBeUndefined();
    expect(fill.strategies?.["resume cv"]).toBe("file");
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(0);
  }, TIMEOUT);

  it("Albireo Energy (address block + factual custom questions): answers what the profile knows, pends the rest", async () => {
    const { ctx } = ctxFor("workable-albireo-energy-DB7E7E5B", {
      Address: "1 Analytical Way", City: "San Francisco", County: "San Francisco", Country: "United States",
      State: "California", Zip: "94105", "field:resume": "@resume",
    });
    const fill = (await pool.run("wk-albireo", (page) => workableDriver.fill(page, ctx))).value;
    // The HVAC years question is factual: it is never drafted, so it stays pending with the person.
    expect(fill.status, JSON.stringify(fill.pending)).toBe("needs_user");
    expect(fill.needsUser?.kind).toBe("questions");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["Do you have HVAC Controls Experience?", "How many years of experience do you have working in the HVAC Controls Industry?"]));
    const b = (re: RegExp) => by(fill, re);
    expect(b(/^address$/i)?.value).toBe("1 Analytical Way");
    expect(b(/^city$/i)?.value).toBe("San Francisco");
    expect(b(/^country$/i)?.value).toBe("United States");
    expect(b(/^state$/i)?.value).toBe("California");
    expect(b(/^zip$/i)?.value).toBe("94105");
    // Work authorization and sponsorship come from the profile, their YES/NO radios by label.
    expect(b(/legally authorized/i)).toMatchObject({ kind: "radio", value: /YES/i });
    expect(b(/require sponsorship/i)).toMatchObject({ kind: "radio", value: /NO/i });
    expect(fill.files).toHaveLength(1);
  }, TIMEOUT);

  it("Andromeda Robotics (story question + LinkedIn): a prepared answer fills the story, the profile fills the rest", async () => {
    const { ctx } = ctxFor("workable-andromeda-robotics-2B149282", {
      "field:resume": "@resume",
      "Of all the organizations you could apply to today, what is the single most compelling reason you chose to pursue an opportunity at Andromeda?":
        "The role needs someone to build the data pipeline end to end. I led the rebuild of an event ingestion pipeline in Go on AWS, cutting p95 latency from 900 ms to 120 ms for 40 enterprise customers. That is the kind of scale Andromeda's robots have to run at.",
      "field:Headline": "Senior Software Engineer",
    });
    const fill = (await pool.run("wk-andromeda", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.pending)).toBe("filled");
    expect(by(fill, /single most compelling reason/i)?.value).toContain("event ingestion pipeline");
    expect(by(fill, /share your linkedin/i)?.value).toContain("linkedin.com/in/test-applicant-norinote");
    expect(by(fill, /^headline$/i)?.value).toBe("Senior Software Engineer");
    expect(by(fill, /legally authorized/i)?.value).toBe("YES");
    expect(by(fill, /require sponsorship/i)?.value).toBe("NO");
  }, TIMEOUT);

  it("Amprius (salary question): a factual salary question is never drafted, it waits for the person", async () => {
    const { ctx } = ctxFor("workable-amprius-50D1F790", { "field:resume": "@resume" });
    const fill = (await pool.run("wk-amprius", (page) => workableDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.pending.map((p) => p.text)).toEqual(expect.arrayContaining(["What is your base salary/hourly rate requirement?"]));
    expect(fill.fields.some((f) => /salary/i.test(f.label))).toBe(false);
  }, TIMEOUT);

  it("submit (local stub only, ALLOW_REAL_SUBMIT=true): clicks once, reads the confirmation", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const { ctx } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" }, { dryRun: false, recordSubmitClick: async () => {} });
    const out = (await pool.run("wk-submit", async (page) => {
      const fill = await workableDriver.fill(page, ctx);
      const submit = await workableDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "submitted", submitClicked: true });
    expect(out.submit.confirmationText).toMatch(/Thank you for applying/);
    expect(server.submits).toBe(1);
  }, TIMEOUT);

  it("does not click submit when the click cannot be recorded (local stub only)", async () => {
    process.env.ALLOW_REAL_SUBMIT = "true";
    const before = server.submits;
    const { ctx, events } = ctxFor("workable-berry-street-4782C909", { "field:resume": "@resume" }, {
      dryRun: false, recordSubmitClick: async () => { throw new Error("database unavailable"); },
    });
    const out = (await pool.run("wk-submit-unrecorded", async (page) => {
      const fill = await workableDriver.fill(page, ctx);
      const submit = await workableDriver.submit(page, ctx);
      return { fill, submit };
    })).value;
    expect(out.fill.status).toBe("filled");
    expect(out.submit).toMatchObject({ status: "failed", submitClicked: false, error: "database unavailable" });
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.submits).toBe(before);
  }, TIMEOUT);
});
