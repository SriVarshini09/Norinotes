/**
 * A bot check that renders in place of the form, wrapped in the site's own chrome: it is the person's to pass, so the run
 * parks as `needs_user` captcha instead of failing with "No application form fields found". Served from 127.0.0.1.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ashbyDriver, createBrowserPool, type BrowserPool, type DriverContext } from "./index.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";

const run = chromiumInstalled();
const NAV = Array.from({ length: 40 }, (_, i) => `<li><a href="/jobs/${i}">Role ${i}</a></li>`).join("");
const PAGES: Record<string, string> = {
  "/robots.txt": "User-agent: *\nAllow: /",
  "/jobs/check": `<html><head><title>Acme Careers</title></head><body><header><nav><ul>${NAV}</ul></nav></header>
    <main><h1>Check your browser</h1><p>Verify you are human by completing the action below.</p>
    <div id="challenge"></div></main>
    <footer>${"Acme is a fictional company used to test this driver. ".repeat(3)}</footer></body></html>`,
};

describe.skipIf(!run)("a bot check where the form should be", () => {
  let tmp: string;
  let server: FixtureServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-botcheck-"));
    server = await startFixtureServer(PAGES);
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 60_000 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it("parks as a captcha for the person, not as a failed run", async () => {
    const resumePath = path.join(tmp, "resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    const events: { step: string; message: string }[] = [];
    const ctx: DriverContext = {
      applicationId: "bot", applyUrl: `${server.origin}/jobs/check`,
      profile: { fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "test.applicant@norinote.test", workAuth: {}, eeo: {} },
      resumePdfPath: resumePath, answers: {}, dryRun: true,
      onEvent: (step, message) => { events.push({ step, message }); },
      recordSubmitClick: async () => { throw new Error("never submits"); },
    };
    const fill = (await pool.run("botcheck", (page) => ashbyDriver.fill(page, ctx))).value;
    expect(fill).toMatchObject({ status: "needs_user", needsUser: { kind: "captcha" } });
    expect(fill.error).toBeUndefined();
    expect(events.some((e) => e.step === "captcha")).toBe(true);
  }, 90_000);
});
