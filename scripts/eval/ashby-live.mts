/**
 * Ashby readiness: dry-fill a list of fresh public Ashby postings with the fictional applicant and measure the fill rate.
 * Prepare (page schema + plan, rule-based without a model key) and fill run for real; the run stops before submit:
 * ALLOW_REAL_SUBMIT is forced off, dryRun is true, and submit is never called. One posting at a time, 2 s apart. The form
 * is always read from the page; jobs.ashbyhq.com/api/ is never called.
 *
 *   npx tsx scripts/eval/ashby-live.mts --targets <targets.json> [--json <out.json>] [--html <dir>] [--ids a,b]
 *
 * targets.json: [{ company, token, id, title, location, url }], from scripts/eval/ashby-targets.mts.
 * Per form: required fields present (discovered with a required mark), required fields filled, and each required field
 * left empty with its cause:
 *   - "person": asked of the person with a readable label and no profile answer (correctly routed: factual, legal,
 *     consent and custom questions are never drafted);
 *   - a miss: "label not read", "profile answer not filled (<slot>)" (the profile has this answer and the field is
 *     still empty), or "dropped (neither filled nor asked)".
 * Wrong fills are filled required fields whose value is not what the field asks for (a contact detail in a question
 * that only mentions it, a URL in "how did you hear about us", a prose answer in a date picker, a menu value that is not
 * one of its options, an upload that is not the resume in the resume field).
 * Discovery also counts the form's own question entries (`[data-field-path]`) that no discovered field covers, and how
 * many are custom types (date picker, multi-select, a second upload, long text).
 * --html saves each form's HTML (only the fictional applicant's values) for building sanitized fixtures.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applications, companies, connect, eq, jobs, loadDotEnv, migrate, resumes, type Db } from "@norinote/db";
import { ashbyDriver, classifyField, createApplication, createBrowserPool, foreignWorkCountry, prepareForm, submitAllowed, type DriverContext, type FillResult } from "@norinote/apply";
import { classifySlot, EEO_SLOTS, LEGAL_SLOTS, questionKind } from "@norinote/answers";
import { seedApplicant, APPLICANT_PROFILE } from "./lib/applicant.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
loadDotEnv(path.join(root, ".env"));
delete process.env.ALLOW_REAL_SUBMIT;
process.env.AI_DAILY_TOKEN_BUDGET = "0";
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const targetsFile = opt("targets");
if (!targetsFile) { console.error("Pass --targets <targets.json>"); process.exit(2); }
const outJson = path.resolve(opt("json", path.join(os.tmpdir(), "ashby-live.json"))!);
const htmlDir = opt("html");
const onlyIds = opt("ids")?.split(",");

type Target = { company: string; token: string; id: string; title: string; location: string; url: string };
const targets = (JSON.parse(readFileSync(targetsFile, "utf8")) as Target[]).filter((t) => !onlyIds || onlyIds.includes(t.id));
const norm = (s: string) => s.toLowerCase().replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();

/** What the profile answers, by the filler's own class (classifyField): the value a filled field must hold. */
type FieldClass = ReturnType<typeof classifyField>;
const CLASS_VALUES: Partial<Record<FieldClass, string>> = {
  first_name: "test", last_name: "applicant", full_name: "test applicant", email: "test.applicant@norinote.test", phone: "415 555 0134",
  linkedin: "linkedin.com/in/test-applicant-norinote", github: "github.com/norinote-test", website: "norinote.test/test-applicant",
  location: "san francisco", country: "united states", resume: "resume.pdf", work_auth: "yes", sponsorship: "no",
};
const UNREAD_LABEL = /^(|type your response|select\.*|select an option|choose\.*|enter.*|your answer)$/i;

type Missing = { label: string; kind: string; widget?: string; cause: string; kindOfQuestion: string };
type Filled = { label: string; value: string; source: string; kind: string; widget?: string };
type Entry = { path: string; title: string; kind: string; required: boolean; date: boolean; multi: boolean; uploads: number; textarea: number };

/**
 * Why a required field was left empty. "person" (correctly routed) is a question only the person can answer, asked as a
 * pending question with a readable label: factual, legal or consent questions Norinote never drafts, and custom questions
 * the profile has no answer for. Everything else is a miss of the driver.
 */
function cause(f: { label: string; kind: string }, pendingTexts: Set<string>): string {
  if (UNREAD_LABEL.test(norm(f.label))) return "label not read";
  if (!pendingTexts.has(norm(f.label))) return "dropped (neither filled nor asked)";
  const cls = classifyField({ label: f.label, kind: f.kind as "text" });
  // The profile only knows the US answer: "able to work from France?" is the person's, correctly asked.
  if ((cls === "work_auth" || cls === "sponsorship") && foreignWorkCountry(f.label)) return "person";
  // A miss is a field whose own shape could hold the profile's answer: a name box, an email box, a menu of places. A
  // yes/no question that merely mentions the city ("comfortable commuting to this job's location?") is the person's.
  const holdsText = ["text", "email", "tel", "textarea", "unknown"].includes(f.kind);
  if (CLASS_VALUES[cls] && (holdsText || (cls === "location" && f.kind === "select"))) return `profile answer not filled (${cls})`;
  return "person";
}
const kindOfQuestion = (label: string) => {
  const slot = classifySlot({ key: label, label, type: "text", required: true, options: [] });
  return LEGAL_SLOTS.has(slot) || EEO_SLOTS.has(slot) ? slot : questionKind(label);
};

/** A filled field whose value is not what the field asks for. */
function wrongFill(f: Filled, discovered: { label: string; kind: string; options?: string[] }[], resumeName: string): string | null {
  const cls = classifyField({ label: f.label, kind: (f.kind as "text") });
  const want = (cls === "work_auth" || cls === "sponsorship") && foreignWorkCountry(f.label) ? undefined : CLASS_VALUES[cls];
  const got = norm(f.value);
  if (want) {
    // A place autocomplete may spell the state out or drop the scheme from a link; a phone keeps its digits.
    const digits = (s: string) => s.replace(/\D/g, "").replace(/^1/, "");
    const ok = got.includes(want) || want.includes(got) || (cls === "resume" && got.includes(norm(resumeName))) || (cls === "phone" && digits(got) === digits(want));
    if (!ok) return `${cls}: filled "${f.value}"`;
  }
  // A date picker cannot hold a sentence: the site rejects it on submit.
  if (f.widget === "date" && !/\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}/.test(f.value)) return `date: filled "${f.value}"`;
  const d = discovered.find((x) => norm(x.label) === norm(f.label));
  if (d?.options?.length && ["select", "radio", "checkbox"].includes(f.kind) && !d.options.map(norm).some((o) => got === o || got.includes(o) || o.includes(got))) {
    return `not an option: "${f.value}"`;
  }
  return null;
}

/** The form's own question entries, as Ashby renders them: title, control kinds, and whether it is a custom type. */
const ENTRIES_SCRIPT = String.raw`function () {
  function text(el) { return (el ? el.innerText : '').replace(/\s+/g, ' ').trim(); }
  return Array.prototype.map.call(document.querySelectorAll('[data-field-path]'), function (e) {
    var titleEl = e.querySelector('.ashby-application-form-question-title');
    var title = text(titleEl).replace(/[*✱]/g, '');
    if (!title) return null;
    var controls = e.querySelectorAll('input:not([type=hidden]),textarea,select');
    var boxes = e.querySelectorAll('input[type=checkbox],input[type=radio]');
    var multi = !!e.querySelector('[aria-multiselectable="true"], .select__control--is-multi') || (boxes.length > 2 && !e.querySelector('button'));
    return {
      path: e.getAttribute('data-field-path'), title: title,
      kind: controls.length ? (controls[0].tagName || '').toLowerCase() : '',
      required: !!e.querySelector('.ashby-application-form-question-title[class*="_required"]'),
      date: !!e.querySelector('.ashby-application-form-input-date, [class*="react-datepicker"], input[type=date]'),
      text: text(e).slice(0, 400),
      multi: multi, uploads: e.querySelectorAll('input[type=file]').length, textarea: e.querySelectorAll('textarea').length,
    };
  }).filter(Boolean);
}`;

async function ensureJob(db: Db, t: Target): Promise<string> {
  const [co] = await db.insert(companies).values({ atsType: "ashby", atsToken: t.token, name: t.company })
    .onConflictDoUpdate({ target: [companies.atsType, companies.atsToken], set: { name: t.company } }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: "ashby", externalId: t.id, title: t.title, applyUrl: t.url, dedupeKey: `ashby-live|${t.id}`, descriptionText: `${t.title} at ${t.company}.` })
    .onConflictDoUpdate({ target: [jobs.atsType, jobs.externalId], set: { applyUrl: t.url } }).returning();
  return job!.id;
}

async function main() {
  const handle = await connect({ pgliteDir: path.join(os.tmpdir(), `norinote-ashby-live-${Date.now()}`) });
  await migrate(handle);
  const db = handle.db;
  const { userId, resumePath } = await seedApplicant(db);
  if (htmlDir) mkdirSync(htmlDir, { recursive: true });
  const pool = createBrowserPool({ size: 1, artifactsDir: path.join(os.tmpdir(), "norinote-ashby-live-artifacts"), spareContexts: 1 });
  await pool.warmUp();
  const results: Record<string, unknown>[] = [];
  try {
    for (const t of targets) {
      const jobId = await ensureJob(db, t);
      const app = await createApplication(db, userId, jobId);
      const appId = app.application!.id;
      const [resume] = await db.insert(resumes).values({ applicationId: appId, content: {}, pdfPath: resumePath }).returning();
      await db.update(applications).set({ status: "preparing", resumeId: resume!.id, receipt: null, answers: {}, pendingQuestions: [] }).where(eq(applications.id, appId));
      let row: typeof applications.$inferSelect | undefined;
      let prep: Awaited<ReturnType<typeof prepareForm>> | null = null;
      try {
        prep = await prepareForm(db, appId, { pool });
        [row] = await db.select().from(applications).where(eq(applications.id, appId));
      } catch (err) {
        console.log(`${t.token}/${t.id}: prepare threw ${String(err).slice(0, 200)}`);
      }
      const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
      const ctx: DriverContext = {
        applicationId: appId, applyUrl: t.url, profile: APPLICANT_PROFILE, resumePdfPath: resumePath, answers: row?.answers ?? {}, dryRun: true,
        onEvent: (step, message, data) => { events.push({ step, message, data }); },
        recordSubmitClick: async () => { throw new Error("live dry runs never submit"); },
      };
      if (submitAllowed(ctx)) throw new Error("refusing: submit would be allowed");
      let fill: FillResult;
      let entries: Entry[] = [];
      try {
        fill = (await pool.run(`ashby-${t.id}`, async (page) => {
          const f = await ashbyDriver.fill(page, ctx);
          entries = (await page.evaluate(`(${ENTRIES_SCRIPT})()`).catch(() => []) as Entry[]).map((e) => ({ ...e, title: e.title.replace(/&nbsp;?/g, " ") }));
          if (htmlDir) {
            const html = await page.locator(".ashby-application-form-container, form").first().evaluate((el) => el.outerHTML).catch(() => "");
            writeFileSync(path.join(htmlDir, `${t.token}-${t.id.slice(0, 8)}.html`), html);
          }
          return f;
        }, { timeoutMs: 120_000 })).value;
      } catch (err) {
        fill = { status: "failed", formUrl: null, fields: [], files: [], pending: [], error: String(err).slice(0, 300), durationMs: 0 };
      }
      const discovered = (events.find((e) => e.step === "discovered")?.data?.fields ?? []) as { label: string; kind: string; required: boolean; widget?: string; options?: string[] }[];
      const filledLabels = new Set([...fill.fields.map((f) => norm(f.label)), ...fill.files.map((f) => norm(f.label))]);
      const required = discovered.filter((f) => f.required);
      const missing = required.filter((f) => !filledLabels.has(norm(f.label)));
      const pendingTexts = new Set(fill.pending.map((p) => norm(p.text)));
      const classified: Missing[] = missing.map((f) => ({ label: f.label, kind: f.kind, widget: f.widget, cause: cause(f, pendingTexts), kindOfQuestion: kindOfQuestion(f.label) }));
      const routed = classified.filter((m) => m.cause === "person");
      const missed = classified.filter((m) => m.cause !== "person");
      const fillEvents = events.filter((e) => e.step === "field_filled");
      const filledFields: Filled[] = fill.fields.map((f) => {
        const ev = fillEvents.find((e) => norm(String(e.data?.label)) === norm(f.label));
        return { label: f.label, value: f.value, source: String(ev?.data?.source ?? ""), kind: f.kind, widget: String(ev?.data?.strategy ?? "") };
      });
      const wrong = filledFields.map((f) => wrongFill(f, discovered, path.basename(resumePath))).filter((x): x is string => !!x);
      // An entry counts as covered when a discovered field carries its title or one of its option texts: a checkbox
      // group is discovered by its option's words, not the heading above it.
      const seenText = discovered.map((f) => norm(f.label)).join(" | ");
      const undiscovered = entries.filter((e) => !seenText.includes(norm(e.title)) && !discovered.some((f) => norm(e.text ?? "").includes(norm(f.label))));
      const custom = entries.filter((e) => e.date || e.multi || e.uploads > 1 || e.textarea > 0);
      const fullyFillable = fill.status !== "failed" && required.length > 0 && missed.length === 0 && wrong.length === 0;
      const r = {
        company: t.company, token: t.token, id: t.id, url: t.url,
        prepare: prep ? { outcome: prep.outcome, reason: prep.reason, source: prep.schema?.source, pending: prep.pending.map((p) => p.text) } : null,
        status: fill.status, needsUser: fill.needsUser, error: fill.error,
        requiredPresent: required.length, requiredFilled: required.length - missing.length,
        routed, missed, wrong,
        pending: fill.pending.map((p) => p.text), filled: fill.fields.length, files: fill.files.length, fullyFillable,
        filledFields, entries: entries.length,
        undiscovered: undiscovered.map((e) => ({ title: e.title.slice(0, 80), date: e.date, multi: e.multi, uploads: e.uploads })),
        customTypes: custom.map((e) => ({ title: e.title.slice(0, 70), date: e.date, multi: e.multi, uploads: e.uploads, textarea: e.textarea, required: e.required })),
        problems: events.filter((e) => /error|unresolved|validation|captcha|verification|form_not_found/.test(e.step)).map((e) => `${e.step}: ${e.message.slice(0, 160)}`),
        discovered,
      };
      results.push(r);
      console.log(`${t.token}/${t.id.slice(0, 8)}: ${fill.status}${fill.needsUser ? ` (${(fill.needsUser as { kind: string }).kind})` : ""}${fill.error ? ` [${fill.error.slice(0, 80)}]` : ""} req ${r.requiredFilled}/${r.requiredPresent} routed ${routed.length} missed ${missed.length}${missed.length ? `: ${missed.map((m) => `${m.label.slice(0, 40)} [${m.cause}]`).join(" | ")}` : ""}${wrong.length ? ` WRONG: ${wrong.join("; ")}` : ""}${undiscovered.length ? ` UNDISCOVERED: ${undiscovered.map((e) => e.title.slice(0, 40)).join(" | ")}` : ""}`);
      await new Promise((res) => setTimeout(res, 2000));
    }
  } finally {
    await pool.close();
    await handle.close();
  }
  const forms = results.length;
  const present = results.reduce((n, r) => n + (r.requiredPresent as number), 0);
  const filled = results.reduce((n, r) => n + (r.requiredFilled as number), 0);
  const routed = results.reduce((n, r) => n + (r.routed as Missing[]).length, 0);
  const wrong = results.reduce((n, r) => n + (r.wrong as string[]).length, 0);
  const causes: Record<string, number> = {};
  for (const r of results) for (const m of r.missed as Missing[]) { const k = m.cause.replace(/ \(.*\)$/, ""); causes[k] = (causes[k] ?? 0) + 1; }
  for (const r of results) if (r.status === "failed") { const k = `form failed: ${String(r.error).slice(0, 60)}`; causes[k] = (causes[k] ?? 0) + 1; }
  const fully = results.filter((r) => r.fullyFillable).length;
  const stopped: Record<string, number> = {};
  for (const r of results) { const k = r.needsUser ? `needs_user:${(r.needsUser as { kind: string }).kind}` : String(r.status); stopped[k] = (stopped[k] ?? 0) + 1; }
  const summary = {
    forms, requiredPresent: present, requiredFilled: filled, routedToPerson: routed, wrongFills: wrong,
    fillRate: present ? filled / present : 0, handledRate: present ? (filled + routed) / present : 0, fullyFillable: fully,
    undiscoveredFields: results.reduce((n, r) => n + (r.undiscovered as unknown[]).length, 0),
    formsWithCustomTypes: results.filter((r) => (r.customTypes as unknown[]).length > 0).length,
    missesByCause: causes, stoppedBy: stopped,
  };
  mkdirSync(path.dirname(outJson), { recursive: true });
  writeFileSync(outJson, JSON.stringify({ at: new Date().toISOString(), summary, results }, null, 1));
  console.log(JSON.stringify(summary));
}

main().catch((err) => { console.error(err); process.exit(1); });
