/**
 * A careers-site application (job atsType "careers-site": the company's own form, no ATS), replayed against LOCAL pages
 * served from 127.0.0.1. No real site, no real submission. The posting is the company page; the driver walks it
 * (careers.ts) and fills the form it finds with the generic machinery — or parks it: a sign-in wall is one step left,
 * a bot check a captcha, a refusal blocked, a gone posting failed, a robots.txt refusal and a page with no form park.
 * Skipped when Chromium is not installed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careersSiteDriver } from "./index.js";
import { POSTING_GONE_REASON, ROBOTS_REASON } from "./drivers/career-site.js";
import { NO_FORM_REASON } from "./drivers/careers-site.js";
import { createBrowserPool, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";

const run = chromiumInstalled();
const TIMEOUT = 90_000;

const page = (body: string, title = "Careers") => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGES: Record<string, string> = {
  "/robots.txt": "User-agent: *\nDisallow: /private",
  "/careers/engineer": page(`<h1>Engineer</h1><p>About the role.</p><form>
    <label>First name <input name="first"></label>
    <label>Last name <input name="last"></label>
    <label>Email <input type="email" name="email"></label>
    <label>Resume <input type="file" name="resume"></label>
    <label>How did you hear about us? <input name="source" required></label>
  </form>`),
  "/careers/hop-job": page(`<h1>Designer</h1><p>About the role.</p><a href="/careers/hop-form">Apply now</a>`),
  "/careers/hop-form": page(`<h1>Designer application</h1><form>
    <label>First name <input name="first"></label>
    <label>Last name <input name="last"></label>
    <label>Email <input type="email" name="email"></label>
    <label>Resume <input type="file" name="cv"></label>
  </form>`, "Apply"),
  "/careers/two-step": page(`<h1>Engineer application</h1><form>
    <fieldset id="p1"><legend>Contact</legend>
      <label>First name <input name="first" required></label>
      <label>Last name <input name="last" required></label>
      <label>Email <input type="email" name="email" required></label>
      <label>Resume <input type="file" name="resume" required></label>
    </fieldset>
    <fieldset id="p2" style="display:none"><legend>Questions</legend>
      <label>Gender <select name="gender" required>
        <option value="">Select one</option><option>Male</option><option>Female</option><option>Decline to self-identify</option>
      </select></label>
      <label>How did you hear about us? <input name="source" required></label>
      <button type="submit">Submit application</button>
    </fieldset>
    <button type="button" id="next" onclick="document.getElementById('p1').style.display='none';document.getElementById('p2').style.display='block'">Next</button>
  </form>`),
  "/careers/signin-job": page(`<h1>Engineer</h1><p>About the role.</p><a href="/login">Apply now</a>`),
  "/login": page(`<h1>Sign in</h1><form><label>Email <input type="email" name="email"></label>
    <label>Password <input type="password" name="password"></label></form>`, "Sign in"),
  "/careers/bot-check": page("<p>Performing security verification</p><p>This website uses a security service to protect against malicious bots.</p>", "Just a moment..."),
  "/careers/denied": page("<h1>Access Denied</h1><p>You don't have permission to access this server.</p><p>Reference #18.1</p>", "Access Denied"),
  "/careers/gone": page("<h1>Sorry, this job is no longer available.</h1><a href='/'>See all jobs</a>"),
  "/careers/nothing": page("<h1>Engineer</h1><p>Read about our values.</p>"),
  "/private/job": page("<h1>Engineer</h1><form><label>Email <input type='email'></label><label>Name <input></label><label>Phone <input type='tel'></label></form>"),
};

const PROFILE: DriverContext["profile"] = {
  fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "+1 415 555 0100",
  location: "San Francisco, CA", country: "US", workAuth: { authorizedUS: true, needsSponsorship: false },
};

describe.skipIf(!run)("the careers-site driver on the company's own form", () => {
  let server: FixtureServer;
  let pool: BrowserPool;
  let tmp: string;
  let resumePath: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-careers-site-"));
    resumePath = path.join(tmp, "resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n% test resume\n%%EOF\n");
    server = await startFixtureServer(PAGES);
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  function ctxFor(p: string, over: Partial<DriverContext> = {}) {
    const events: { step: string; message: string }[] = [];
    const ctx: DriverContext = {
      applicationId: "app-1", applyUrl: `${server.origin}${p}`, profile: PROFILE, resumePdfPath: resumePath,
      answers: { "field:source": "LinkedIn" }, dryRun: true,
      onEvent: (step, message) => { events.push({ step, message }); },
      recordSubmitClick: async () => { throw new Error("a dry run never submits"); },
      ...over,
    };
    return { ctx, events };
  }

  const fill = (p: string, over: Partial<DriverContext> = {}) =>
    pool.run("careers-site-e2e", (page: Page) => careersSiteDriver.fill(page, ctxFor(p, over).ctx), { timeoutMs: 80_000 }).then((r) => r.value);

  it("fills the company's own single-page form from the profile and the plan, and never submits", async () => {
    const out = await fill("/careers/engineer");
    expect(out.status, JSON.stringify(out.needsUser ?? out.pending)).toBe("filled");
    const by = (re: RegExp) => out.fields.find((f) => re.test(f.label));
    expect(by(/first name/i)?.value).toBe("Ada");
    expect(by(/last name/i)?.value).toBe("Lovelace");
    expect(by(/email/i)?.value).toBe("ada@example.com");
    expect(by(/hear about us/i)?.value).toBe("LinkedIn");
    expect(out.files.map((f) => f.path)).toEqual([resumePath]);
    expect(out.pending).toEqual([]);
  }, TIMEOUT);

  it("follows the posting's Apply link to a separate form page on the same site and fills it", async () => {
    const out = await fill("/careers/hop-job");
    expect(out.status, JSON.stringify(out.needsUser ?? out.pending)).toBe("filled");
    expect(out.formUrl).toBe(`${server.origin}/careers/hop-form`);
    expect(out.fields.find((f) => /first name/i.test(f.label))?.value).toBe("Ada");
    expect(out.files.length).toBe(1);
  }, TIMEOUT);

  it("fills a two-step form page by page, with the EEO question on the form's own decline option", async () => {
    const out = await fill("/careers/two-step");
    expect(out.status, JSON.stringify(out.needsUser ?? out.pending)).toBe("filled");
    const by = (re: RegExp) => out.fields.find((f) => re.test(f.label));
    expect(by(/first name/i)?.value).toBe("Ada");
    expect(by(/email/i)?.value).toBe("ada@example.com");
    expect(out.files.length).toBe(1);
    // No EEO choice in the profile: the form's own decline option, never an identity pick.
    expect(by(/^gender$/i)?.value).toBe("Decline to self-identify");
    expect(by(/hear about us/i)?.value).toBe("LinkedIn");
    // The dry run stops before submit: no submit control was filled as a field, and nothing was sent.
    expect(out.fields.some((f) => /submit/i.test(f.label))).toBe(false);
  }, TIMEOUT);

  it("leaves a required question without an answer to the person, never a guess", async () => {
    const out = await fill("/careers/engineer", { answers: {} });
    expect(out.status).toBe("needs_user");
    expect(out.needsUser).toMatchObject({ kind: "questions" });
    expect(out.pending.map((p) => p.text)).toEqual(["How did you hear about us?"]);
    expect(out.fields.find((f) => /first name/i.test(f.label))?.value).toBe("Ada");
  }, TIMEOUT);

  it("parks a sign-in wall behind the Apply link as one step left", async () => {
    const out = await fill("/careers/signin-job");
    expect(out.status).toBe("needs_user");
    expect(out.needsUser).toMatchObject({ kind: "account" });
  }, TIMEOUT);

  it("tells bot checks, refusals, gone postings, robots.txt and empty pages apart", async () => {
    expect(await fill("/careers/bot-check")).toMatchObject({ status: "needs_user", needsUser: { kind: "captcha" } });
    expect(await fill("/careers/denied")).toMatchObject({ status: "needs_user", needsUser: { kind: "blocked" } });
    expect(await fill("/careers/gone")).toMatchObject({ status: "failed", error: POSTING_GONE_REASON });
    expect(await fill("/careers/nothing")).toMatchObject({ status: "needs_user", needsUser: { kind: "unsupported", reason: NO_FORM_REASON } });
    expect(await fill("/private/job")).toMatchObject({ status: "needs_user", needsUser: { kind: "unsupported", reason: ROBOTS_REASON } });
    expect(server.hits).not.toContain("GET /private/job");
  }, TIMEOUT);
});
