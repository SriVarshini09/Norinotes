/**
 * Date pickers (Ashby's `input.ashby-application-form-input-date`, a text box that opens a calendar): a date goes in, and
 * an answer that is not a date ("Two weeks after an offer") becomes the person's question instead of a sentence typed into
 * a calendar the site will reject. Replayed on 127.0.0.1 against the same markup Ashby renders.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserPool, type BrowserPool, type DriverContext } from "./index.js";
import { discoverFields } from "./form.js";
import { fillFields, parseDateValue } from "./fill.js";
import { chromiumInstalled, startFixtureServer, type FixtureServer } from "./test-helpers.js";

const run = chromiumInstalled();
const START = "2027-03-01";

/** An Ashby question entry around a date input, as the live form renders it. */
const page = (extra = "") => `<!doctype html><html><body>
<form class="ashby-application-form-container">
  <div class="ashby-application-form-field-entry" data-field-path="c1a7-start">
    <label class="ashby-application-form-question-title _required_1x2y3">When can you start a new role? ✱</label>
    <div class="ashby-application-form-input-date-wrapper">
      <input type="text" class="ashby-application-form-input-date" placeholder="Pick date..." aria-required="true" required>
    </div>
    <div class="react-datepicker__month" role="listbox" aria-label="month 2027-03"><div class="react-datepicker__day" role="option" aria-label="Choose Monday, March 1st, 2027">1</div></div>
  </div>
  ${extra}
  <button type="submit">Submit application</button>
</form>
</body></html>`;

describe("reading a date answer", () => {
  it("takes a date and refuses a sentence", () => {
    expect(parseDateValue("2027-03-01")?.toISOString().slice(0, 10)).toBe("2027-03-01");
    expect(parseDateValue("03/01/2027")?.toISOString().slice(0, 10)).toBe("2027-03-01");
    expect(parseDateValue("March 2027")).toBeInstanceOf(Date);
    expect(parseDateValue("Two weeks after an offer")).toBeNull();
    expect(parseDateValue("ASAP")).toBeNull();
  });
});

describe.skipIf(!run)("Ashby date pickers on a replayed form", () => {
  let tmp: string;
  let resumePath: string;
  let server: FixtureServer;
  let pool: BrowserPool;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "norinote-dates-"));
    resumePath = path.join(tmp, "Test_Applicant_Resume.pdf");
    await writeFile(resumePath, "%PDF-1.4\n%%EOF\n");
    server = await startFixtureServer({ "/start-date.html": page() });
    pool = createBrowserPool({ size: 1, artifactsDir: path.join(tmp, "artifacts"), timeoutMs: 60_000, spareContexts: 1 });
  });
  afterAll(async () => {
    await pool.close();
    await server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const ctxFor = (answers: Record<string, string>) => {
    const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
    const ctx: DriverContext = {
      applicationId: "date", applyUrl: `${server.origin}/start-date.html`,
      profile: { fullName: "Test Applicant", firstName: "Test", lastName: "Applicant", email: "test.applicant@norinote.test", workAuth: {}, eeo: {} },
      resumePdfPath: resumePath, answers, dryRun: true,
      onEvent: (step, message, data) => { events.push({ step, message, data }); },
      recordSubmitClick: async () => {},
    };
    return { ctx, events };
  };

  it("types a real date and reads it back", async () => {
    const { ctx } = ctxFor({ "field:c1a7-start": START });
    const fill = (await pool.run("date-real", async (page) => {
      await page.goto(`${server.origin}/start-date.html`, { waitUntil: "domcontentloaded" });
      const fields = await discoverFields(page, [".ashby-application-form-container"]);
      expect(fields[0]?.widget).toBe("date");
      return fillFields(page, ctx, fields);
    })).value;
    expect(fill.pending).toEqual([]);
    expect(fill.filled[0]).toMatchObject({ label: "When can you start a new role?", value: "03/01/2027" });
    expect(fill.strategies["when can you start a new role"]).toBe("date");
    expect(server.hits.some((h) => /POST/.test(h))).toBe(false);
  }, 90_000);

  it("asks the person when the answer is not a date", async () => {
    const { ctx, events } = ctxFor({ "field:c1a7-start": "Two weeks after an offer" });
    const { fill, typed } = (await pool.run("date-prose", async (page) => {
      await page.goto(`${server.origin}/start-date.html`, { waitUntil: "domcontentloaded" });
      const out = await fillFields(page, ctx, await discoverFields(page, [".ashby-application-form-container"]));
      return { fill: out, typed: await page.locator("input.ashby-application-form-input-date").inputValue() };
    })).value;
    expect(fill.filled).toEqual([]);
    expect(fill.pending.map((p) => p.text)).toEqual(["When can you start a new role?"]);
    expect(typed).toBe("");
    expect(events.some((e) => e.step === "field_pending")).toBe(true);
  }, 90_000);
});
