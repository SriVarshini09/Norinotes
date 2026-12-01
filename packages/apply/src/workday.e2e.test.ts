import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserPool, detectDriver, profileFromRows, workdayApplyUrl, workdayDriver, workdaySite, WORKDAY_REASON, WORKDAY_SIGN_IN_REASON, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";

const run = chromiumInstalled();

describe("Workday URLs", () => {
  it("recognises a tenant's posting on both hosts, with and without a locale", () => {
    expect(detectDriver("https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1")?.name).toBe("workday");
    expect(detectDriver("https://acme.wd1.myworkdayjobs.com/en-US/External/job/NYC/Engineer_R1/apply/applyManually")?.name).toBe("workday");
    expect(detectDriver("https://wd5.myworkdaysite.com/en-US/recruiting/acme/External/job/NYC/Engineer_R1")?.name).toBe("workday");
    expect(detectDriver("https://acme.com/careers")).toBeNull();
    expect(detectDriver("https://notmyworkdayjobs.com/acme/job/1")).toBeNull();
  });

  it("reads the tenant, career site and posting path", () => {
    expect(workdaySite("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1")).toEqual({
      tenant: "nvidia", host: "nvidia.wd5.myworkdayjobs.com", site: "NVIDIAExternalCareerSite", jobPath: "job/US-CA-Santa-Clara/Engineer_JR1",
    });
    expect(workdaySite("https://wd5.myworkdaysite.com/recruiting/acme/External/job/NYC/Engineer_R1")).toEqual({
      tenant: "acme", host: "wd5.myworkdaysite.com", site: "External", jobPath: "job/NYC/Engineer_R1",
    });
    expect(workdaySite("https://acme.wd1.myworkdayjobs.com/External")).toBeNull();
  });

  it("derives the wizard's address from a posting, and from its own address", () => {
    const posting = "https://acme.wd1.myworkdayjobs.com/en-US/External/job/NYC/Engineer_R1";
    expect(workdayApplyUrl(posting)).toBe("https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1/apply/applyManually");
    expect(workdayApplyUrl(`${posting}/apply/applyManually`)).toBe("https://acme.wd1.myworkdayjobs.com/External/job/NYC/Engineer_R1/apply/applyManually");
    expect(workdayApplyUrl("https://acme.com/jobs/1")).toBeNull();
  });

  it("says what the sign-in step needs, without ever asking for a password", () => {
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/sign in/i);
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/never stores your password/i);
    expect(WORKDAY_SIGN_IN_REASON).toMatch(/never creates accounts/i);
    expect(WORKDAY_REASON).toMatch(/apply yourself/i);
  });
});

describe("the address a Workday form asks for, from the profile", () => {
  it("maps the parts of the home address", () => {
    const p = profileFromRows({ email: "a@b.c" }, {
      contact: { fullName: "Ada Lovelace", address1: "1 Analytical Way", city: "Oakland", state: "CA", zip: "94607", country: "US" },
      location: "Oakland, CA", workAuth: {}, eeo: {},
    });
    expect(p.address).toEqual({ line1: "1 Analytical Way", city: "Oakland", state: "CA", zip: "94607" });
  });
});

const SIGNED_IN = new Set<string>();

function postingPage(signedIn: boolean): string {
  return `<!doctype html><meta charset="utf-8"><title>Engineer at Acme</title>
<h1>Engineer</h1>
<button data-automation-id="utilityButtonSignIn">Sign In</button>
<a data-automation-id="adventureButton" href="/acme/External/job/NYC/Engineer_R1/apply/applyManually">Apply</a>
${signedIn ? "" : `<div data-automation-id="startYourApplicationPanel"><a data-automation-id="applyManually" href="/acme/External/job/NYC/Engineer_R1/apply/applyManually">Apply Manually</a></div>`}`;
}

function signInPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Sign In</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar">
    <li data-automation-id="progressBarActiveStep">current step 1 of 6<br>Create Account/Sign In</li>
    <li>step 2 of 6<br>My Information</li>
  </ol>
  <div role="group">
    <label for="email">Email Address</label><input type="email" id="email">
    <label for="password">Password</label><input type="password" id="password">
    <button data-automation-id="SignInWithEmailButton">Sign in with email</button>
  </div>
</div>`;
}

function myInformationPage(signedIn: boolean): string {
  if (!signedIn) return signInPage();
  return `<!doctype html><meta charset="utf-8"><title>My Information</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar">
    <li>step 1 of 6<br>Create Account/Sign In</li>
    <li data-automation-id="progressBarActiveStep">current step 2 of 6<br>My Information</li>
    <li>step 3 of 6<br>My Experience</li>
  </ol>
  <div data-automation-id="formField-legalName--firstName" data-fkit-id="name--legalName--firstName">
    <label for="firstName">Given Name(s)*</label><input type="text" id="firstName">
  </div>
  <div data-automation-id="formField-legalName--lastName" data-fkit-id="name--legalName--lastName">
    <label for="lastName">Family Name*</label><input type="text" id="lastName">
  </div>
  <div data-automation-id="formField-email" data-fkit-id="email--email">
    <label for="email2">Email Address*</label><input type="email" id="email2">
  </div>
  <div data-automation-id="formField-phoneNumber" data-fkit-id="phoneNumber--phoneNumber">
    <label for="phone">Phone Number*</label><input type="tel" id="phone">
  </div>
  <button data-automation-id="pageFooterNextButton" onclick="location.href='/review'">Save and Continue</button>
</div>`;
}

/** The last step: nothing to fill, and the button that sends it. */
function reviewPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Review</title>
<div data-automation-id="applyFlowPage">
  <ol data-automation-id="progressBar"><li data-automation-id="progressBarActiveStep">current step 6 of 6<br>Review</li></ol>
  <p>Review your application before you submit it.</p>
  <button data-automation-id="pageFooterNextButton">Submit</button>
</div>`;
}

describe.skipIf(!run)("Workday, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FixtureServer;
  let pool: BrowserPool;
  let ctx: DriverContext;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-workday-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    // The tenant's own pages: a posting, its Apply choice, the sign-in step, My Information once signed in, and Review.
    const pages: Record<string, string> = {};
    const serve = (route: string, html: () => string) => Object.defineProperty(pages, route, { enumerable: true, get: html });
    serve("/posting", () => postingPage(SIGNED_IN.size > 0));
    serve("/acme/External/job/NYC/Engineer_R1", () => postingPage(SIGNED_IN.size > 0));
    serve("/acme/External/job/NYC/Engineer_R1/apply/applyManually", () => myInformationPage(SIGNED_IN.size > 0));
    serve("/review", reviewPage);
    server = await startFixtureServer(pages);
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 80_000, spareContexts: 0 });
    ctx = {
      applicationId: "wd-1", applyUrl: `${server.origin}/posting`,
      profile: {
        fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "+1 415 555 0100",
        location: "San Francisco, CA", country: "US", workAuth: { authorizedUS: true, needsSponsorship: false },
      },
      resumePdfPath: resumePath, answers: {}, dryRun: true,
      onEvent: () => {}, recordSubmitClick: async () => {},
    };
  });

  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it("parks the sign-in step as the one step left, and never types into it", async () => {
    SIGNED_IN.clear();
    const events: { step: string; message: string }[] = [];
    const fill = (await pool.run("wd-wall", (page) => workdayDriver.fill(page, { ...ctx, onEvent: (s, m) => { events.push({ step: s, message: m }); } }))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser).toEqual({ kind: "account", reason: WORKDAY_SIGN_IN_REASON });
    expect(fill.fields).toEqual([]);
    expect(events.some((e) => e.step === "sign_in")).toBe(true);
  }, 90_000);

  it("after the person signs in, opens the application again and fills the wizard page", async () => {
    const events: { step: string; message: string }[] = [];
    const fill = (await pool.run("wd-fill", (page) => workdayDriver.fill(page, {
      ...ctx, resumePdfPath: resumePath,
      handoff: async () => { SIGNED_IN.add("signed in"); return true; },
      onEvent: (s, m) => { events.push({ step: s, message: m }); },
    }))).value;
    expect(fill.needsUser, JSON.stringify(fill.needsUser)).toBeUndefined();
    expect(fill.fields.map((f) => f.label).sort()).toEqual(["Email Address", "Family Name", "Given Name(s)", "Phone Number"]);
    expect(fill.fields.find((f) => f.label === "Given Name(s)")?.value).toBe("Ada");
    expect(events.some((e) => e.step === "sign_in_done")).toBe(true);
    expect(events.find((e) => e.step === "workday_step")?.message).toMatch(/My Information/);
  }, 90_000);
});
