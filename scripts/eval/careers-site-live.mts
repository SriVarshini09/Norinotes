/**
 * Careers-site readiness: dry-fill fresh US postings collected from companies' own careers sites with the fictional
 * applicant, and measure what Nori can do. The companies come from scripts/eval/careers-site-targets.mts; their
 * postings are collected with the live careers-site connector (the polite layer, robots.txt included, exactly as the
 * worker reads boards). Prepare and fill run for real; the run stops before submit: ALLOW_REAL_SUBMIT is deleted,
 * dryRun is true, and recordSubmitClick throws, so a submit click would fail the run loudly.
 *
 * Spend stays at zero: no model key is read (OPENAI_API_KEY is removed) and the daily token budget is 0, so every
 * answer comes from the profile slots and the rule-based fallbacks.
 *
 *   npx tsx scripts/eval/careers-site-targets.mts                       # companies into the local PGlite
 *   npx tsx scripts/eval/careers-site-live.mts [--n 18] [--per-company 3]
 *       [--json scripts/eval/results/careers-site-run1.json] [--only Company,Company]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { applications, companies, eq, connect, jobs, migrate, resumes, type Db } from "@norinote/db";
import { getConnector, type NormalizedJob } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import {
  careersSiteDriver, createApplication, createBrowserPool, prepareForm, submitAllowed,
  type DriverContext, type FillResult, type PrepareFormResult,
} from "@norinote/apply";
import { APPLICANT_PROFILE, seedApplicant } from "./lib/applicant.js";

const here = path.dirname(new URL(import.meta.url).pathname);

delete process.env.ALLOW_REAL_SUBMIT;
delete process.env.OPENAI_API_KEY;
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const targetsFile = path.resolve(here, opt("targets", "careers-site-targets.json")!);
const outJson = path.resolve(opt("json", "scripts/eval/results/careers-site-run1.json")!);
const N = Number(opt("n", "18"));
const PER_COMPANY = Number(opt("per-company", "3"));
const ONLY = opt("only")?.split(",");
const pgliteDir = process.env.CAREERS_EVAL_PGLITE ?? path.join(os.tmpdir(), "norinote-careers-site-eval");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const cutoff = Date.now() - 7 * 86_400_000;

type Target = { company: string; token: string; domain: string | null };
const targets: Target[] = (JSON.parse(readFileSync(targetsFile, "utf8")) as Target[]).filter((t) => !ONLY || ONLY.includes(t.company));

/** Jobs the board read returned for one company, with what was kept and why. */
type SiteRead = {
  company: string; token: string; ms: number;
  found: number; freshUs: number; undated: number; nonUs: number;
  complete: boolean; error?: string; picked: number;
};

type FillRow = {
  company: string; token: string; url: string; title: string; location: string | null; postedAt: string | null;
  prepare: { outcome: PrepareFormResult["outcome"]; reason?: string; fields?: number } | null;
  status: FillResult["status"]; needsUserKind?: string; needsUserReason?: string; error?: string;
  fieldsFilled: number; files: number; fromProfile: number; fromPlan: number; pending: string[];
  problems: string[]; ms: number;
};

const events: { step: string; message: string; data?: Record<string, unknown> }[] = [];

async function ensureJob(db: Db, t: Target, j: NormalizedJob): Promise<string> {
  const [companyRow] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.atsToken, t.token)).limit(1);
  const [job] = await db.insert(jobs).values({
    companyId: companyRow!.id, atsType: "careers-site", externalId: j.externalId, title: j.title,
    location: j.location ?? null, remote: j.remote, descriptionText: j.descriptionText || `${j.title} at ${companyRow!.name}.`,
    applyUrl: j.applyUrl, ...(j.postedAt ? { postedAt: j.postedAt } : {}), dedupeKey: `careers-site-live|${j.externalId}`,
  }).onConflictDoUpdate({ target: [jobs.atsType, jobs.externalId], set: { applyUrl: j.applyUrl, title: j.title } }).returning();
  return job!.id;
}

async function main() {
  const handle = await connect({ pgliteDir });
  await migrate(handle);
  const db = handle.db;
  const { userId, resumePath } = await seedApplicant(db);
  const pool = createBrowserPool({ size: 1, artifactsDir: path.join(os.tmpdir(), "norinote-careers-site-live-artifacts"), spareContexts: 0 });
  await pool.warmUp();
  const connector = getConnector("careers-site");

  const reads: SiteRead[] = [];
  const picks: { company: string; token: string; job: NormalizedJob }[] = [];
  const perCompany = new Map<string, number>();

  // 1. Collect: read every careers site with the connector, keep fresh US postings, at most PER_COMPANY per company.
  for (const t of targets) {
    const started = Date.now();
    const read: SiteRead = { company: t.company, token: t.token, ms: 0, found: 0, freshUs: 0, undated: 0, nonUs: 0, complete: true, picked: 0 };
    try {
      const res = await connector.listJobs(t.token);
      const result = Array.isArray(res) ? { jobs: res, complete: true } : res;
      read.found = result.jobs.length;
      read.complete = result.complete;
      for (const j of result.jobs) {
        const us = isUsPlace(j.location, j.remote);
        if (!j.postedAt) { read.undated++; continue; }
        if (!us) { read.nonUs++; continue; }
        if (j.postedAt.getTime() < cutoff) continue;
        read.freshUs++;
        if ((perCompany.get(t.company) ?? 0) >= PER_COMPANY || picks.length >= N) continue;
        perCompany.set(t.company, (perCompany.get(t.company) ?? 0) + 1);
        read.picked++;
        picks.push({ company: t.company, token: t.token, job: j });
      }
      console.error(`${t.company}: ${read.found} postings, ${read.freshUs} fresh US (picked ${read.picked})`);
    } catch (err) {
      read.error = String(err instanceof Error ? err.message : err).slice(0, 160);
      console.error(`${t.company}: read failed: ${read.error}`);
    }
    read.ms = Date.now() - started;
    reads.push(read);
    await sleep(2000);
  }

  // 2. Dry-fill each picked posting: prepare from the form page, then the driver fills; nothing is submitted.
  const fills: FillRow[] = [];
  for (const p of picks) {
    const j = p.job;
    const jobId = await ensureJob(db, { company: p.company, token: p.token, domain: null }, j);
    const app = await createApplication(db, userId, jobId);
    const appId = app.application!.id;
    const [resume] = await db.insert(resumes).values({ applicationId: appId, content: {}, pdfPath: resumePath }).returning();
    await db.update(applications).set({ status: "preparing", resumeId: resume!.id, receipt: null, answers: {}, pendingQuestions: [] }).where(eq(applications.id, appId));

    events.length = 0;
    let prep: PrepareFormResult | null = null;
    try { prep = await prepareForm(db, appId, { pool }); } catch (err) { console.error(`${p.company}: prepare threw ${String(err).slice(0, 120)}`); }
    const [row] = await db.select().from(applications).where(eq(applications.id, appId));
    const ctx: DriverContext = {
      applicationId: appId, applyUrl: j.applyUrl, jobTitle: j.title, companyName: p.company,
      profile: APPLICANT_PROFILE, resumePdfPath: resumePath, answers: row?.answers ?? {}, dryRun: true,
      onEvent: (step, message, data) => { events.push({ step, message, data }); },
      recordSubmitClick: async () => { throw new Error("live dry runs never submit"); },
    };
    if (submitAllowed(ctx)) throw new Error("refusing: submit would be allowed");

    let fill: FillResult;
    try {
      fill = (await pool.run(`careers-${appId}`, (page) => careersSiteDriver.fill(page, ctx), { timeoutMs: 150_000 })).value;
    } catch (err) {
      fill = { status: "failed", formUrl: null, fields: [], files: [], pending: [], error: String(err).slice(0, 300), durationMs: 0 };
    }
    const source = (s: unknown) => (s === "profile" || s === "eeo" ? "profile" : s === "plan" ? "plan" : null);
    const fromProfile = events.filter((e) => e.step === "field_filled" && source(e.data?.source) === "profile").length;
    const fromPlan = events.filter((e) => e.step === "field_filled" && source(e.data?.source) === "plan").length;
    const r: FillRow = {
      company: p.company, token: p.token, url: j.applyUrl, title: j.title, location: j.location ?? null,
      postedAt: j.postedAt ? j.postedAt.toISOString() : null,
      prepare: prep ? { outcome: prep.outcome, ...(prep.reason ? { reason: prep.reason } : {}), ...(prep.schema ? { fields: prep.schema.fields.length } : {}) } : null,
      status: fill.status, ...(fill.needsUser ? { needsUserKind: fill.needsUser.kind, needsUserReason: fill.needsUser.reason } : {}),
      ...(fill.error ? { error: fill.error.slice(0, 300) } : {}),
      fieldsFilled: fill.fields.length, files: fill.files.length, fromProfile, fromPlan,
      pending: fill.pending.map((x) => x.text.slice(0, 120)),
      problems: events.filter((e) => /error|unresolved|validation|captcha|unsupported|robots|blocked|career_site/.test(e.step)).map((e) => `${e.step}: ${e.message.slice(0, 140)}`),
      ms: fill.durationMs,
    };
    fills.push(r);
    console.log(`${p.company}: ${r.status}${r.needsUserKind ? ` (${r.needsUserKind})` : ""}, fields ${r.fieldsFilled} (profile ${r.fromProfile}, plan ${r.fromPlan}), pending ${r.pending.length}, ${Math.round(r.ms / 100) / 10} s`);
    if (r.problems.length) console.log(`    ${r.problems.slice(0, 3).join(" | ")}`);
    await sleep(1500);
  }

  // 3. Summary: the same measures the Workday and Lever live runs report.
  const statusOf = (s: string) => fills.filter((f) => f.status === s).length;
  const kinds: Record<string, number> = {};
  for (const f of fills) if (f.needsUserKind) kinds[f.needsUserKind] = (kinds[f.needsUserKind] ?? 0) + 1;
  const ms = fills.map((f) => f.ms).sort((a, b) => a - b);
  const summary = {
    sites: {
      curated: targets.length, read: reads.length,
      withFreshUs: reads.filter((r) => r.freshUs > 0).length,
      empty: reads.filter((r) => !r.error && r.found === 0).length,
      readFailed: reads.filter((r) => r.error).length,
      incomplete: reads.filter((r) => !r.complete && !r.error).length,
    },
    postings: { found: reads.reduce((n, r) => n + r.found, 0), freshUs: reads.reduce((n, r) => n + r.freshUs, 0), undated: reads.reduce((n, r) => n + r.undated, 0), picked: picks.length },
    fills: {
      total: fills.length, filledNeedingNothing: statusOf("filled"),
      needsUser: fills.filter((f) => f.status === "needs_user").length,
      needsUserKinds: kinds, failed: statusOf("failed"),
      reachedAForm: fills.filter((f) => f.fieldsFilled > 0 || f.files > 0 || f.pending.length > 0).length,
      fieldsFilled: fills.reduce((n, f) => n + f.fieldsFilled, 0),
      fromProfile: fills.reduce((n, f) => n + f.fromProfile, 0),
      fromPlan: fills.reduce((n, f) => n + f.fromPlan, 0),
      filesUploaded: fills.reduce((n, f) => n + f.files, 0),
      toThePerson: fills.reduce((n, f) => n + f.pending.length, 0),
      avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0,
      p50Ms: ms.length ? ms[Math.floor(ms.length / 2)]! : 0,
    },
    spend: "$0.00 — no model key, AI_DAILY_TOKEN_BUDGET=0, rule-based fallback only",
  };
  mkdirSync(path.dirname(outJson), { recursive: true });
  writeFileSync(outJson, JSON.stringify({ at: new Date().toISOString(), summary, sites: reads, fills }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  await pool.close();
  await handle.close();
}

main().catch((err) => { console.error(err); process.exit(1); });
