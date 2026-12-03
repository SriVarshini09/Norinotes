/**
 * The apply decision over a targets file (scripts/verify/*-targets.mts output), through the real pipeline and with no model
 * key: heuristic specs (the rule-based fallback while the AI is down), a lane for the fictional applicant, matchNewJobs,
 * then decideApplies. This is the same decision autopilot and the batches use; the live fill evals do not run it, so the
 * two outputs are joined by target id.
 *
 *   npx tsx scripts/verify/verify-decisions.mts --system greenhouse|lever|ashby|workday|careers --targets t.json --out d.json
 *
 * Greenhouse, Lever and Ashby postings get their real description text from the same public APIs the target pickers read
 * (polite gaps); Workday and careers-site targets have titles and locations only, so their specs are thinner on purpose.
 */
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { companies, connect, jobs, lanes, loadDotEnv, migrate, shortlist } from "@norinote/db";
import { decideApplies, matchNewJobs, understandJob } from "@norinote/match";
import { getJson } from "@norinote/ingest";
import { seedApplicant } from "../eval/lib/applicant.js";

loadDotEnv(path.resolve(import.meta.dirname, "../../.env"));
// This harness is dry-run only: it refuses to run with a real submission allowed, rather than switching it off.
if (process.env.ALLOW_REAL_SUBMIT) {
  console.error("Refusing to run: ALLOW_REAL_SUBMIT is set, and the verify harness never submits.");
  process.exit(2);
}
process.env.AI_DAILY_TOKEN_BUDGET = "0";
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const SYSTEM = opt("system");
const targetsFile = opt("targets");
if (!SYSTEM || !targetsFile) { console.error("Pass --system and --targets"); process.exit(2); }
const outJson = path.resolve(opt("out", `verify-decisions-${SYSTEM}.json`)!);
const ATS: Record<string, string> = { careers: "careers-site" };
const atsType = ATS[SYSTEM] ?? SYSTEM;


type Target = { company: string; token: string; id: string; title: string; location: string; createdAt?: string; url: string };
const targets = JSON.parse(readFileSync(targetsFile, "utf8")) as Target[];
const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();

/** The posting's own description text, from the same public APIs the target pickers read. Null where there is none. */
async function description(t: Target): Promise<string | null> {
  try {
    if (SYSTEM === "greenhouse") {
      const body = await getJson<{ content?: string }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t.token)}/jobs/${t.id}?questions=false&content=true`);
      return body?.content ? strip(body.content).slice(0, 6000) : null;
    }
    if (SYSTEM === "lever") {
      const list = await getJson<Array<{ id: string; descriptionPlain?: string }>>(`https://api.lever.co/v0/postings/${encodeURIComponent(t.token)}?mode=json`);
      const p = Array.isArray(list) ? list.find((x) => x.id === t.id) : null;
      return p?.descriptionPlain ? p.descriptionPlain.slice(0, 6000) : null;
    }
    if (SYSTEM === "ashby") {
      const body = await getJson<{ jobs?: Array<{ id: string; descriptionPlain?: string; descriptionHtml?: string }> }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t.token)}`);
      const p = body?.jobs?.find((x) => x.id === t.id);
      return p ? (p.descriptionPlain ?? (p.descriptionHtml ? strip(p.descriptionHtml) : "")).slice(0, 6000) || null : null;
    }
  } catch { return null; }
  return null;
}

const LANE = {
  name: "Software engineering (eval)",
  titles: ["Software Engineer", "Senior Software Engineer", "Full Stack Engineer", "Backend Engineer", "Frontend Engineer", "Platform Engineer", "DevOps Engineer", "Infrastructure Engineer", "Engineer", "Developer"],
  locations: ["San Francisco, CA", "San Francisco Bay Area", "Seattle, WA", "New York, NY", "Austin, TX", "United States"],
  remote: true,
  minFit: 0.6,
};

async function main() {
  const handle = await connect({ pgliteDir: path.join(os.tmpdir(), `norinote-decide-${SYSTEM}-${Date.now()}`) });
  await migrate(handle);
  const db = handle.db;
  const now = new Date();
  const { userId } = await seedApplicant(db);
  await db.insert(lanes).values({ userId, name: LANE.name, titles: LANE.titles, locations: LANE.locations, remote: LANE.remote, minFit: LANE.minFit, enabled: true });
  const byKey = new Map<string, Target>();
  const jobIds: string[] = [];
  for (const t of targets) {
    const [co] = await db.insert(companies).values({ atsType: atsType as never, atsToken: t.token, name: t.company })
      .onConflictDoUpdate({ target: [companies.atsType, companies.atsToken], set: { name: t.company } }).returning();
    const postedAt = t.createdAt && Number.isFinite(Date.parse(t.createdAt)) ? new Date(t.createdAt) : now;
    const [job] = await db.insert(jobs).values({
      companyId: co!.id, atsType: atsType as never, externalId: t.id, title: t.title, applyUrl: t.url, location: t.location || null,
      remote: /remote/i.test(t.location), postedAt, dedupeKey: `decide-${SYSTEM}|${t.token}|${t.id}`,
    }).onConflictDoUpdate({ target: [jobs.atsType, jobs.externalId], set: { location: t.location || null } }).returning();
    const jobId = job!.id;
    jobIds.push(jobId);
    byKey.set(`${t.token}|${t.id}`, t);
  }
  // Specs first (heuristic without a key), then the descriptions where the public API has them, then a re-read for those.
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (const t of targets) {
    const [job] = await db.select().from(jobs).where(and(eq(jobs.atsType, atsType as never), eq(jobs.externalId, t.id)));
    const text = SYSTEM === "workday" || SYSTEM === "careers" ? null : await description(t);
    if (text) await db.update(jobs).set({ descriptionText: text }).where(eq(jobs.id, job!.id));
    await sleep(1500);
  }
  const specMs0 = Date.now();
  const specResults: { id: string; spec: string; descriptionChars: number; ms: number }[] = [];
  for (const t of targets) {
    const [job] = await db.select().from(jobs).where(and(eq(jobs.atsType, atsType as never), eq(jobs.externalId, t.id)));
    const t0 = Date.now();
    const u = await understandJob(db, job!.id);
    specResults.push({ id: `${t.token}-${t.id}`, spec: u.heuristic ? "heuristic" : `model ${u.spec.roleFamily}`, descriptionChars: job!.descriptionText.length, ms: Date.now() - t0 });
  }
  const specMs = Date.now() - specMs0;
  const matchMs0 = Date.now();
  const matched = await matchNewJobs(db, jobIds, { now });
  const matchMs = Date.now() - matchMs0;
  const savedRows = await db.select({ jobId: shortlist.jobId, fit: shortlist.fit }).from(shortlist).where(and(eq(shortlist.userId, userId), inArray(shortlist.jobId, jobIds)));
  const savedFit = new Map(savedRows.map((r) => [r.jobId, r.fit]));
  const matchedIds = new Set(savedRows.map((r) => r.jobId));
  // Why a job has no shortlist row: the matcher's own gates (years) or the lane/fit floor.
  const gateReason = new Map<string, string>();
  const scoredFit = new Map<string, number>();
  for (const stats of Object.values(matched.perUser)) {
    for (const g of stats.gated ?? []) if (g.jobId) gateReason.set(g.jobId, g.reasons?.[0] ?? "gated");
    for (const it of stats.items ?? []) if (it.jobId) scoredFit.set(it.jobId, it.fit);
  }
  const decideMs0 = Date.now();
  const decision = await decideApplies(db, userId, { now });
  const decideMs = Date.now() - decideMs0;
  const byJob = new Map(decision.decisions.map((d) => [d.jobId, d]));
  const out = targets.map((t, i) => {
    const d = byJob.get(jobIds[i]!);
    const spec = specResults[i]!;
    const reason = d?.reasons?.[0]
      ?? gateReason.get(jobIds[i]!)
      ?? (scoredFit.has(jobIds[i]!) ? `fit ${scoredFit.get(jobIds[i]!)!.toFixed(2)} below the lane's minimum 0.6` : null)
      ?? (matchedIds.has(jobIds[i]!) ? [] : ["no shortlist row: lane or fit floor"]);
    return {
      id: `${t.token}-${t.id}`, company: t.company, title: t.title, location: t.location,
      matched: matchedIds.has(jobIds[i]!),
      fit: d?.fit ?? savedFit.get(jobIds[i]!) ?? scoredFit.get(jobIds[i]!) ?? null,
      action: d?.action ?? (matchedIds.has(jobIds[i]!) ? "unknown" : (gateReason.has(jobIds[i]!) ? "skip_gated" : "no_match")),
      group: d?.group ?? null,
      reasons: reason,
      spec: spec.spec, descriptionChars: spec.descriptionChars, specMs: spec.ms,
    };
  });
  const counts: Record<string, number> = {};
  for (const r of out) counts[r.action] = (counts[r.action] ?? 0) + 1;
  writeFileSync(outJson, JSON.stringify({
    at: new Date().toISOString(), system: SYSTEM, aggressiveness: decision.aggressiveness, weekUsed: decision.weekUsed, weekLeft: decision.weekLeft,
    pipeline: { specMs, matchMs, decideMs, matchedRows: matchedIds.size, pairsFitted: matched.pairsFitted, saved: matched.saved },
    counts, results: out,
  }, null, 1));
  console.log(JSON.stringify({ system: SYSTEM, counts, pipeline: { specMs, matchMs, decideMs, saved: matched.saved } }));
  await handle.close();
}

main().catch((err) => { console.error(err); process.exit(1); });
