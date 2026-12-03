/** Shared machinery for the live dry-fill evals (Workable, Rippling): fresh postings in, prepared + dry-filled, numbers out. */
import os from "node:os";
import path from "node:path";
import { applications, companies, connect, eq, jobs, loadDotEnv, migrate, resumes, type Db } from "@norinote/db";
import { createApplication, createBrowserPool, prepareForm, submitAllowed, type Driver, type DriverContext, type FillResult } from "@norinote/apply";
import { classifyField } from "@norinote/apply";
import { seedApplicant, APPLICANT_PROFILE } from "./applicant.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
loadDotEnv(path.join(root, ".env"));
delete process.env.ALLOW_REAL_SUBMIT;
process.env.AI_DAILY_TOKEN_BUDGET = "0";

export type Target = { company: string; url: string; title: string; location: string; ats: "workable" | "rippling" };

export type Row = {
  company: string; url: string; title: string; location: string;
  prepare: { outcome: string; reason?: string } | null;
  status: string; needsUser?: { kind: string; reason: string }; error?: string;
  required: number; filledRequired: number; pending: string[]; unansweredByPlan: string[];
  fields: { label: string; value: string; kind: string; source: string }[];
  wrongFills: string[]; problems: string[]; ms: number;
};

/** The profile the values of these field classes must come from; a value that is not theirs is a wrong fill. */
const PROFILE_CLASSES: Record<string, (v: string) => boolean> = {
  first_name: (v) => v === APPLICANT_PROFILE.firstName,
  last_name: (v) => v === APPLICANT_PROFILE.lastName,
  full_name: (v) => v === APPLICANT_PROFILE.fullName,
  email: (v) => v === APPLICANT_PROFILE.email,
  // Either direction: a picker may keep the digits bare ("4155550134") where the profile carries the country code.
  phone: (v) => { const pd = APPLICANT_PROFILE.phone!.replace(/\D/g, ""); const vd = v.replace(/\D/g, ""); return pd.endsWith(vd) || vd.endsWith(pd); },
  // The dialing-code picker holds the country, not the number.
  phone_country: (v) => (APPLICANT_PROFILE.country === "US" ? /united states|\+1\b/i : () => true).test(v),
  linkedin: (v) => v.includes("linkedin.com/in/test-applicant-norinote"),
  website: (v) => v.includes("norinote.test/test-applicant"),
  github: (v) => v.includes("github.com/norinote-test"),
  resume: () => true,
};

/** Which fields the plan prepared for this job (to tell "the plan answered it" from "the profile only"). */
async function planAnswerKeys(db: Db, applicationId: string): Promise<string[]> {
  const [row] = await db.select({ answers: applications.answers }).from(applications).where(eq(applications.id, applicationId)).limit(1);
  return Object.keys(row?.answers ?? {});
}

async function ensureJob(db: Db, t: Target): Promise<string> {
  const token = t.company.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const [co] = await db.insert(companies).values({ atsType: t.ats, atsToken: token, name: t.company })
    .onConflictDoUpdate({ target: [companies.atsType, companies.atsToken], set: { name: t.company } }).returning();
  const [job] = await db.insert(jobs).values({ companyId: co!.id, atsType: t.ats, externalId: t.url, title: t.title, applyUrl: t.url, dedupeKey: `live|${t.url}`, descriptionText: `${t.title} at ${t.company}.` })
    .onConflictDoUpdate({ target: [jobs.atsType, jobs.externalId], set: { applyUrl: t.url } }).returning();
  return job!.id;
}

/**
 * Prepare and dry-fill one target for real, never submitting. Returns the numbers: how many required fields the run
 * filled, which it left to the person, and which filled values do not belong (a name in the city box, an invented answer).
 */
export async function dryFill(db: Db, userId: string, resumePath: string, pool: ReturnType<typeof createBrowserPool>, driver: Driver, t: Target): Promise<Row> {
  const jobId = await ensureJob(db, t);
  const app = await createApplication(db, userId, jobId);
  const appId = app.application!.id;
  const [resume] = await db.insert(resumes).values({ applicationId: appId, content: {}, pdfPath: resumePath }).returning();
  await db.update(applications).set({ status: "preparing", resumeId: resume!.id, receipt: null, answers: {}, pendingQuestions: [] }).where(eq(applications.id, appId));
  let prep: Awaited<ReturnType<typeof prepareForm>> | null = null;
  try { prep = await prepareForm(db, appId, { pool, noModel: true }); } catch (err) { console.log(`${t.company}: prepare threw ${String(err).slice(0, 160)}`); }
  const [row] = await db.select().from(applications).where(eq(applications.id, appId));
  const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];
  const ctx: DriverContext = {
    applicationId: appId, applyUrl: t.url, profile: APPLICANT_PROFILE, resumePdfPath: resumePath, answers: row?.answers ?? {}, dryRun: true,
    onEvent: (step, message, data) => { events.push({ step, message, data }); },
    recordSubmitClick: async () => { throw new Error("a live dry run never submits"); },
  };
  if (submitAllowed(ctx)) throw new Error("refusing: submit would be allowed");
  let fill: FillResult;
  try {
    fill = (await pool.run(`live-${t.company}`, (page) => driver.fill(page, ctx), { timeoutMs: 150_000 })).value;
  } catch (err) {
    fill = { status: "failed", formUrl: null, fields: [], files: [], pending: [], error: String(err).slice(0, 300), durationMs: 0 };
  }

  // The discovered required fields: from the discovery event, so a field neither filled nor pended is counted too.
  const discovered = (events.filter((e) => e.step === "discovered").at(-1)?.data?.fields ?? []) as { label: string; required?: boolean; kind?: string }[];
  const requiredLabels = discovered.filter((f) => f.required).map((f) => f.label);
  const filledLabels = new Set([...fill.fields.map((f) => f.label), ...fill.files.map((f) => f.label)]);
  const pendingLabels = new Set(fill.pending.map((p) => p.text));
  // A required field neither filled nor pended never made it onto the page: not fully handled.
  const unhandled = requiredLabels.filter((l) => !filledLabels.has(l) && !pendingLabels.has(l) && !filledLabels.has(l.replace(/\*+$/, "").trim()));
  const planKeys = new Set(await planAnswerKeys(db, appId));
  const fields = [
    ...fill.fields.map((f) => ({ label: f.label, value: f.value, kind: f.kind, source: planKeys.has(`field:${f.label}`) || planKeys.has(f.label) ? "plan-or-profile" : "profile" })),
    ...fill.files.map((f) => ({ label: f.label, value: path.basename(f.path), kind: "file", source: "profile" })),
  ];
  return {
    company: t.company, url: t.url, title: t.title, location: t.location,
    prepare: prep ? { outcome: prep.outcome, reason: prep.reason } : null,
    status: fill.status, needsUser: fill.needsUser, error: fill.error,
    required: requiredLabels.length, filledRequired: requiredLabels.filter((l) => filledLabels.has(l)).length,
    pending: fill.pending.map((p) => p.text), unansweredByPlan: unhandled,
    fields,
    problems: events.filter((e) => /field_error|validation_error|captcha|unsupported|stuck/.test(e.step)).map((e) => `${e.step}: ${e.message.slice(0, 160)}`),
    ms: fill.durationMs,
    wrongFills: checkFills(fields),
  };
}

/** Filled values that are not what they claim to be: a name in the city box, an email without an @, another person's data. */
export function checkFills(fields: { label: string; value: string; kind: string }[]): string[] {
  const wrongFills: string[] = [];
  for (const f of fields) {
    // The dialing-code picker holds the country, not the number: its own check.
    const cls = /^phone country code$/i.test(f.label) ? "phone_country" : classifyField({ label: f.label, kind: f.kind === "file" ? "file" : "text" });
    const check = PROFILE_CLASSES[cls];
    if (check && !check(f.value)) wrongFills.push(`${f.label} = ${f.value.slice(0, 60)} (expected the profile's ${cls})`);
    if (cls === "email" && !f.value.includes("@")) wrongFills.push(`${f.label} = ${f.value.slice(0, 60)} (not an email)`);
  }
  return wrongFills;
}

/** Open the database and the browser pool a live dry-fill run needs, with the fictional applicant seeded. */
export async function openLiveRun(name: string) {
  const handle = await connect({ pgliteDir: path.join(os.tmpdir(), `norinote-${name}-live-${Date.now()}`) });
  await migrate(handle);
  const { userId, resumePath } = await seedApplicant(handle.db);
  const pool = createBrowserPool({ size: 1, artifactsDir: path.join(os.tmpdir(), `norinote-${name}-live-artifacts`), spareContexts: 0 });
  await pool.warmUp();
  return { db: handle.db, userId, resumePath, pool, close: async () => { await pool.close(); await handle.close(); } };
}

/** The summary the report leads with. */
export function summarize(rows: Row[]): Record<string, unknown> {
  const handled = rows.filter((r) => r.status === "filled" || (r.status === "needs_user" && r.needsUser?.kind === "questions" && r.unansweredByPlan.length === 0));
  const required = rows.reduce((n, r) => n + r.required, 0);
  const filledRequired = rows.reduce((n, r) => n + r.filledRequired, 0);
  const wrong = rows.reduce((n, r) => n + r.wrongFills.length, 0);
  return {
    forms: rows.length,
    fullyHandled: handled.length,
    reachedTheForm: rows.filter((r) => r.status !== "failed").length,
    requiredFields: required,
    requiredFieldsFilled: filledRequired,
    requiredFieldsFilledPct: required ? Math.round((filledRequired / required) * 100) : 0,
    leftToThePerson: rows.reduce((n, r) => n + r.pending.length, 0),
    wrongFills: wrong,
    wrongFillDetail: rows.flatMap((r) => r.wrongFills),
  };
}
