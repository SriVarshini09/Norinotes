/**
 * Three Workday tenants' application wizards, replayed locally (packages/apply/src/fixtures/workday-*.html).
 *
 * Every tenant lays its wizard out its own way, and the account step keeps the wizard itself out of reach without an
 * account, which Norinote never creates. These fixtures are the wizard as Workday renders it (a `div[data-automation-id=
 * formField-*]` per field with its own `data-fkit-id`, a label ending in `*` when required, dropdowns that are a button
 * opening a listbox, search prompts, and a progress bar), with three different tenant shapes: six steps with an address
 * block, a source prompt and voluntary disclosures; five steps with no disclosures and different required fields; and
 * seven steps with two question pages and a Self Identify page. What the driver has to read is the page, never a tenant.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserPool, workdayDriver, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";

const run = chromiumInstalled();
const TIMEOUT = 120_000;

const PROFILE: DriverContext["profile"] = {
  fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "test.applicant@norinote.test", phone: "+1 415 555 0134",
  linkedin: "https://www.linkedin.com/in/test-applicant-norinote", location: "Oakland, CA", country: "US",
  address: { line1: "1 Analytical Way", city: "Oakland", state: "California", zip: "94607" },
  workAuth: { authorizedUS: true, needsSponsorship: false },
  eeo: { gender: "decline", veteran: "decline", race: "decline", disability: "I do not want to answer" },
};

describe.skipIf(!run)("Workday tenants, replayed locally", () => {
  let tmp: string;
  let resumePath: string;
  let server: FixtureServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-workday-forms-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    server = await startFixtureServer();
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 100_000, spareContexts: 0 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  function ctxFor(fixture: string, answers: Record<string, string> = {}, over: Partial<DriverContext> = {}) {
    const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
    const ctx: DriverContext = {
      applicationId: `wd-${fixture}`, applyUrl: `${server.origin}/workday-${fixture}.html`,
      profile: PROFILE, resumePdfPath: resumePath, answers, dryRun: true,
      onEvent: (step, message, data) => { events.push({ step, message, data }); },
      recordSubmitClick: async () => { throw new Error("a dry run never submits"); },
      ...over,
    };
    return { ctx, events };
  }

  const sections = (events: { step: string; message: string; data?: Record<string, unknown> }[]) =>
    events.filter((e) => e.step === "workday_step").map((e) => String(e.message).replace(/^Workday step \d+\/\d+|^Workday step \d+( of \d+)?(: )?/, "").trim());

  it("Northwind (six steps): fills every required field across sections, declines where the person declined, and stops at Review", async () => {
    const { ctx, events } = ctxFor("northwind", {
      "field:primaryQuestionnaire--q3": "Because the platform team ships the tools I have used for years.",
      "field:primaryQuestionnaire--q4": "Kubernetes;Terraform",
      "field:source--source": "LinkedIn",
      "field:termsAndConditions--acceptTermsAndAgreements": "Yes",
    });
    const fill = (await pool.run("wd-northwind", (page) => workdayDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.pending)).toBe("filled");
    const by = (re: RegExp) => fill.fields.find((f) => re.test(f.label));
    expect(by(/given name/i)?.value).toBe("Test");
    expect(by(/family name/i)?.value).toBe("Applicant");
    expect(by(/^email/i)?.value).toBe("test.applicant@norinote.test");
    expect(by(/phone country|country phone code/i)?.value).toMatch(/United States/);
    expect(by(/postal code/i)?.value).toBe("94607");
    expect(by(/address line 1/i)?.value).toBe("1 Analytical Way");
    expect(by(/^state$/i)?.value).toBe("California");
    expect(by(/hear about us/i)?.value).toBe("LinkedIn");
    expect(by(/^gender$/i)?.value).toMatch(/wish to answer/i);
    expect(by(/veteran status/i)?.value).toMatch(/wish to answer/i);
    expect(by(/disability status/i)?.value).toMatch(/do not want to answer/i);
    expect(by(/authorized to work/i)?.value).toBe("Yes");
    expect(by(/require sponsorship/i)?.value).toBe("No");
    expect(fill.files.map((f) => f.label)).toEqual(["Upload a file (5MB max)"]);
    // The wizard's sections, read off the progress bar: the driver fills all of them and stops at Review.
    expect(sections(events)).toEqual(["My Information", "My Experience", "Application Questions", "Voluntary Disclosures", "Review"]);
    expect(events.some((e) => e.step === "submit")).toBe(false);
    expect(server.hits.filter((h) => h.startsWith("POST"))).toEqual([]);
  }, TIMEOUT);

  it("Northwind without the person's own answers: the disclosures and the terms go to the person, never a guess", async () => {
    // Everything the profile can answer, so the run reaches the disclosures page: the EEO answers and the attestation
    // are the person's own, and without them nothing is ticked.
    const { ctx } = ctxFor("northwind", {
      "field:primaryQuestionnaire--q3": "Because the platform team ships the tools I have used for years.",
      "field:primaryQuestionnaire--q4": "Kubernetes;Terraform",
      "field:source--source": "LinkedIn",
    }, { profile: { ...PROFILE, eeo: {} } });
    const fill = (await pool.run("wd-northwind-bare", (page) => workdayDriver.fill(page, ctx))).value;
    expect(fill.status).toBe("needs_user");
    expect(fill.needsUser).toMatchObject({ kind: "questions" });
    // A required self-identification question without the person's choice gets the form's own "I don't wish to answer",
    // never an identity pick; a checkbox group and the terms checkbox with no answer stay for the person.
    expect(fill.pending.map((p) => p.text).sort()).toEqual(["Disability Status", "I Agree"]);
    expect(fill.fields.find((f) => f.label === "Gender")?.value).toMatch(/wish to answer/i);
    expect(fill.fields.find((f) => f.label === "Veteran Status")?.value).toMatch(/wish to answer/i);
    for (const label of ["Disability Status", "I Agree"]) expect(fill.fields.find((f) => f.label === label)).toBeUndefined();
    expect(fill.fields.find((f) => /given name/i.test(f.label))?.value).toBe("Test");
    // A menu question that is left for the person carries its options, so they answer it in one tap.
    const disability = fill.pending.find((p) => p.text === "Disability Status");
    expect(disability?.options).toEqual(expect.arrayContaining(["Yes, I have a disability", "I do not want to answer"]));
  }, TIMEOUT);

  it("Contoso (five steps, no disclosures): a different shape, and a factual question left to the person", async () => {
    // Without the person's own answer the wizard stops at the first page: a question about their history is never guessed.
    const bare = (await pool.run("wd-contoso-bare", (page) => workdayDriver.fill(page, ctxFor("contoso", {}).ctx))).value;
    expect(bare.status).toBe("needs_user");
    expect(bare.pending.map((p) => p.text)).toEqual(["Have you worked for Contoso before?"]);
    expect(bare.fields.find((f) => /have you worked/i.test(f.label))).toBeUndefined();

    // Answered, the same wizard runs to Review, with the work-authorisation answers taken from the profile.
    const { ctx, events } = ctxFor("contoso", { "field:previousWorker--candidateIsPreviousWorker": "No" });
    const fill = (await pool.run("wd-contoso", (page) => workdayDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.pending)).toBe("filled");
    expect(fill.fields.find((f) => /have you worked/i.test(f.label))?.value).toBe("No");
    expect(fill.fields.find((f) => /first name/i.test(f.label))?.value).toBe("Test");
    expect(fill.fields.find((f) => /legally authorized/i.test(f.label))?.value).toBe("Yes");
    expect(fill.fields.find((f) => /require sponsorship/i.test(f.label))?.value).toBe("No");
    expect(sections(events)).toEqual(["My Information", "My Experience", "Application Questions", "Review"]);
  }, TIMEOUT);

  it("Fabrikam (seven steps): two question pages and a Self Identify page, with the years question left to the person", async () => {
    // Years with a skill is a fact only the person has: unanswered, it stops the wizard there rather than being drafted.
    const bare = (await pool.run("wd-fabrikam-bare", (page) => workdayDriver.fill(page, ctxFor("fabrikam", {
      "field:primaryQuestionnaire--q3": "A batch pipeline that moved 40 million rows a night.",
    }).ctx))).value;
    expect(bare.status).toBe("needs_user");
    expect(bare.pending.map((p) => p.text)).toEqual(["How many years of experience do you have with data pipelines?"]);
    expect(bare.fields.find((f) => /describe a data platform/i.test(f.label))?.value).toMatch(/batch pipeline/);

    // With their answer, the wizard runs through both question pages, the disclosures and Self Identify, to Review.
    const { ctx, events } = ctxFor("fabrikam", {
      "field:primaryQuestionnaire--q2": "6",
      "field:primaryQuestionnaire--q3": "A batch pipeline that moved 40 million rows a night.",
      "field:termsAndConditions--acceptTermsAndAgreements": "Yes",
      // The Self Identify page's own questions: the person's answers, one per field.
      "field:selfIdentifiedDisabilityData--disabilityForm": "English",
      "field:selfIdentifiedDisabilityData--disabilityStatus": "I do not want to answer",
    });
    const fill = (await pool.run("wd-fabrikam", (page) => workdayDriver.fill(page, ctx))).value;
    expect(fill.status, JSON.stringify(fill.needsUser ?? fill.pending)).toBe("filled");
    expect(fill.fields.find((f) => /right to work/i.test(f.label))?.value).toBe("Yes");
    expect(fill.fields.find((f) => /years of experience/i.test(f.label))?.value).toBe("6");
    expect(fill.fields.find((f) => /race\/ethnicity/i.test(f.label))?.value).toMatch(/wish to answer/i);
    expect(fill.fields.find((f) => /check one of the boxes/i.test(f.label))?.value).toMatch(/do not want to answer/i);
    expect(fill.fields.find((f) => /^language$/i.test(f.label))?.value).toBe("English");
    const seen = sections(events);
    expect(seen).toEqual(["My Information", "My Experience", "Application Questions 1 of 2", "Application Questions 2 of 2", "Voluntary Disclosures", "Self Identify", "Review"]);
  }, TIMEOUT);
});
