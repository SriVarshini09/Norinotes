/**
 * The outcome-engine smoke benchmark (PRE-70, flywheel Layer 3): deterministic, offline (no model calls, no network),
 * and honest about what a smoke run can say.
 *
 *   npx tsx scripts/eval/outcome-engine-bench.mts [--tag run1]
 *
 * It builds a synthetic world with a fixed seed (three persons, 540 submitted applications across three job systems and
 * three role families, planted interview rates, mail signals delivered through the real `syncMailSignals` seam, real
 * `createApplication`/`transitionApplication`/`markSent` calls for the person actions and pipeline events), then checks
 * the engine against what was planted and against the documented formulas:
 *
 * 1. Capture - the ledger holds exactly the rows the real pipeline calls performed; the fixture mail sync records every
 *    planted signal once and nothing on its second pass; "no reply yet" is never stored (planted-silent applications
 *    read as the derived `no_response` state and have no `outcomes` row).
 * 2. Aggregates - the per-source and per-emphasis segments recover the planted rates (closeness to each bucket's own
 *    planted mean), honour the settled-denominator rule, the 5-sample gate and the time window; the emphasis reader
 *    (`emphasisOfApplications`) agrees with what was planted in the resumes.
 * 3. Posteriors - the shrinkage formula's exact values on the fixture's buckets, recomputed from the pooled prior the
 *    engine actually selected; k=0 shows the prior and the interval collapses to the point; a pooled prior switches on
 *    only past `k_pool >= POOLED_MIN`; the interval holds ~90% of the posterior's mass; the confidence gate separates
 *    small from settled buckets.
 * 4. Determinism - the whole measurement runs twice from the same seed into two fresh in-memory databases and every
 *    number must match exactly.
 *
 * Everything is synthetic (persons are `person-N@example.test`, jobs are ordinary titles). Results JSON:
 * scripts/eval/results/outcome-<tag>.json; writeup: docs/eval/outcome-<tag>.md. Cost: $0.00 (no provider calls).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applications, companies, eq, jobs, outcomes, resumes, shortlist, users } from "@norinote/db";
import { connect, migrate, type Db } from "@norinote/db";
import { createApplication, markSent, transitionApplication } from "@norinote/apply";
import {
  COLD_START_RATE, POOLED_MIN, PRIOR_STRENGTH, betaCdf, conversionSegments, emphasisOfApplications,
  fixtureMailSource, listOutcomeLedger, pooledConversionCounts, posteriorFor, resolveApplication,
  syncMailSignals, type SegmentRow,
} from "@norinote/match";

const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1]! : "run1";
const here = path.dirname(fileURLToPath(import.meta.url));
const resultPath = path.join(here, "results", `outcome-${TAG}.json`);
const docPath = path.resolve(here, "../..", `docs/eval/outcome-${TAG}.md`);

// ---- the deterministic world ----------------------------------------------------------------------------------------

const SEED = 20261203;
const NOW = new Date("2026-12-03T00:00:00Z");
const DAY = 86_400_000;

const rng = (seed: number) => {
  let s = seed;
  return () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Planted truth (interview-rate points): a base per job system, a multiplier per role family and per emphasis. */
const PLANTED = {
  sources: { greenhouse: 0.12, ashby: 0.08, lever: 0.04 } as Record<string, number>,
  families: { "Software Engineer": 1, "Registered Nurse": 0.7, "Product Manager": 0.5 } as Record<string, number>,
  emphasis: { kept: 1.8, measured: 1, off: 1 } as Record<string, number>,
  rejectionShare: 0.45, replyShare: 0.2, settledDaysAgo: 45, freshCount: 8, appsPerUser: 162,
};
const SOURCES = ["greenhouse", "ashby", "lever"] as const;
const EMPHASIS = ["kept", "measured", "off"] as const;
const FAMILY_TITLES = Object.keys(PLANTED.families);

type Seed = {
  id: string; userId: string; source: string; title: string; emphasis: "kept" | "measured" | "off";
  submittedAt: Date; planted: number; outcome: "interview" | "rejection" | "reply" | null; silent: boolean;
};

type Built = {
  apps: Seed[];
  /** What the smoke trail (real createApplication / transitions / markSent) performed, counted at source. */
  smoke: { maybeApplied: number; submitted: number; sent: number };
  /** syncMailSignals over every planted signal: recorded once, then nothing. */
  mail: { recorded: number; secondSyncRecorded: number; planted: number };
};

async function buildWorld(db: Db): Promise<Built> {
  const random = rng(SEED);
  const userIds: string[] = [];
  for (const i of [1, 2, 3]) {
    const [u] = await db.insert(users).values({ email: `person-${i}@example.test`, passwordHash: "x" }).returning();
    userIds.push(u!.id);
  }
  const companyIds = new Map<string, string>();
  for (const s of SOURCES) {
    const [c] = await db.insert(companies).values({ name: `${s[0]!.toUpperCase()}${s.slice(1)} Co`, atsType: s, atsToken: `${s}-bench` }).returning();
    companyIds.set(s, c!.id);
  }

  const apps: Seed[] = [];
  const signals: { userId: string; applicationId: string; kind: "reply" | "interview" | "rejection" | "offer"; at: Date }[] = [];
  let n = 0;
  for (const userId of userIds) {
    for (let i = 0; i < PLANTED.appsPerUser; i++) {
      const source = SOURCES[i % 3]!;
      const title = FAMILY_TITLES[Math.floor(i / 3) % 3]!;
      const emphasis = EMPHASIS[Math.floor(random() * 3)]!;
      const [j] = await db.insert(jobs).values({
        companyId: companyIds.get(source)!, atsType: source, externalId: `j${n}`, title,
        applyUrl: `https://job-boards.${source}.io/bench/jobs/${n}`, dedupeKey: `bench-${n}`,
      }).returning();
      const submittedAt = new Date(NOW.getTime() - PLANTED.settledDaysAgo * DAY - (i % 10) * DAY);
      const [a] = await db.insert(applications).values({
        userId, jobId: j!.id, status: "submitted", submittedAt, approvedAt: submittedAt, tailoringVersion: "v1",
      }).returning();
      // The planted emphasis is materialised the way production records it: through the resume's tailoring report.
      if (emphasis !== "off") {
        const [res] = await db.insert(resumes).values({
          applicationId: a!.id, content: {}, pages: 1,
          atsChecks: { tailoring: { renderLoop: { rounds: [{ round: 1, action: "selection", fit: 0.5, calibrated: 0.5, gaps: 2 }], stopReason: "below-target", added: emphasis === "kept" ? ["Built the matcher"] : [] } } },
        }).returning();
        await db.update(applications).set({ resumeId: res!.id }).where(eq(applications.id, a!.id));
      }
      const planted = Math.min(0.6, PLANTED.sources[source]! * PLANTED.families[title]! * PLANTED.emphasis[emphasis]!);
      const roll = random();
      const outcome = roll < planted ? "interview" as const
        : roll < planted + (1 - planted) * PLANTED.rejectionShare ? "rejection" as const
          : roll < planted + (1 - planted) * (PLANTED.rejectionShare + PLANTED.replyShare) ? "reply" as const : null;
      if (outcome) {
        const at = new Date(submittedAt.getTime() + (2 + Math.floor(random() * 18)) * DAY);
        signals.push({ userId, applicationId: a!.id, kind: outcome, at });
      }
      apps.push({ id: a!.id, userId, source, title, emphasis, submittedAt, planted, outcome, silent: outcome === null });
      n++;
    }
    // A fresh cohort inside the 30-day window: pending everywhere, never settled, no outcomes, never emphasised.
    for (let i = 0; i < PLANTED.freshCount; i++) {
      const source = SOURCES[i % 3]!;
      const [j] = await db.insert(jobs).values({
        companyId: companyIds.get(source)!, atsType: source, externalId: `f${n}`, title: "Software Engineer",
        applyUrl: `https://job-boards.${source}.io/bench/jobs/f${n}`, dedupeKey: `bench-f-${n}`,
      }).returning();
      const submittedAt = new Date(NOW.getTime() - 5 * DAY);
      const [a] = await db.insert(applications).values({ userId, jobId: j!.id, status: "submitted", submittedAt, approvedAt: submittedAt, tailoringVersion: "v1" }).returning();
      apps.push({ id: a!.id, userId, source, title: "Software Engineer", emphasis: "off", submittedAt, planted: PLANTED.sources[source]!, outcome: null, silent: true });
      n++;
    }
  }

  // The smoke trail through the real state machine, one per person: two maybe rows the person Applied on (creating the
  // application, then the pipeline queued -> preparing -> needs_user -> submitted by the person's word), two more left
  // as still-unacted maybes (no event: a pending maybe is not an action). Fresh jobs, so the trail's applications are
  // their own and the cohort's 540 stay untouched.
  const smoke = { maybeApplied: 0, submitted: 0, sent: 0 };
  for (const userId of userIds) {
    for (let m = 0; m < 4; m++) {
      // A company of its own per smoke job: createApplication's 30-day same-company-same-title rule must not refuse
      // them, and these applications are the point of the smoke trail, not duplicates.
      const userIndex = userIds.indexOf(userId);
      const [c] = await db.insert(companies).values({ name: `Smoke Co ${userIndex}-${m}`, atsType: "greenhouse", atsToken: `smoke-bench-${userIndex}-${m}` }).returning();
      const [j] = await db.insert(jobs).values({
        companyId: c!.id, atsType: "greenhouse", externalId: `m${userIndex}-${m}`, title: "Software Engineer",
        applyUrl: `https://job-boards.greenhouse.io/smoke/bench-${userIndex}-${m}`, dedupeKey: `bench-m-${userIndex}-${m}`,
      }).returning();
      await db.insert(shortlist).values({ userId, jobId: j!.id, fit: 0.55, fitMap: [], reasons: [], status: "maybe" });
      if (m < 2) {
        const at = new Date(NOW.getTime() - 5 * DAY);
        const res = await createApplication(db, userId, j!.id, { now: at });
        if (!res.created) throw new Error("bench seed: the maybe Apply should have created an application");
        smoke.maybeApplied++;
        await transitionApplication(db, res.application.id, "preparing", { now: at });
        await transitionApplication(db, res.application.id, "needs_user", { now: at });
        const sent = await markSent(db, res.application.id, { now: new Date(at.getTime() + 3_600_000) });
        if (!sent.ok) throw new Error(`bench seed: markSent refused: ${sent.reason}`);
        smoke.submitted++;
        smoke.sent++;
        // A reply reaches the person's mailbox a day after their word: one more mail signal through the same seam.
        signals.push({ userId, applicationId: res.application.id, kind: "reply", at: new Date(at.getTime() + 2 * DAY) });
      }
    }
  }

  // Mail signals go through the real seam - the function the Gmail provider will call - and its idempotence is checked.
  const mail = { recorded: 0, secondSyncRecorded: 0, planted: signals.length };
  for (const userId of userIds) {
    mail.recorded += (await syncMailSignals(db, userId, fixtureMailSource(signals.filter((s) => s.userId === userId)))).recorded;
    mail.secondSyncRecorded += (await syncMailSignals(db, userId, fixtureMailSource(signals.filter((s) => s.userId === userId)))).recorded;
  }
return { apps, smoke, mail };
}

// ---- measuring ------------------------------------------------------------------------------------------------------

type Check = { name: string; pass: boolean; got: unknown; want: unknown };
const ok = (name: string, pass: boolean, got: unknown, want: unknown): Check => ({ name, pass, got, want });
const shortOf = (r: SegmentRow) => ({
  key: r.key, group: r.group, applications: r.applications, settled: r.settled, pending: r.pending,
  responses: r.responses, interviews: r.interviews, rejections: r.rejections, offers: r.offers, noResponse: r.noResponse,
  responseRate: r.responseRate, interviewRate: r.interviewRate, smallSample: r.smallSample, posterior: r.posterior,
});
const isSettled = (a: Seed) => a.submittedAt.getTime() <= NOW.getTime() - 30 * DAY;

async function measure(db: Db, built: Built) {
const checks: Check[] = [];
  const userIds = [...new Set(built.apps.map((a) => a.userId))];
  const first = userIds[0]!;
  const smokePerUser = built.smoke.submitted / userIds.length;

  // -- capture
  const storedRows = await db.select().from(outcomes);
  checks.push(ok("mail: the sync recorded every planted signal exactly once", storedRows.length === built.mail.planted, storedRows.length, built.mail.planted));
  checks.push(ok("mail: syncing the same fixture twice records nothing", built.mail.secondSyncRecorded === 0, built.mail.secondSyncRecorded, 0));
  const silentOne = built.apps.find((a) => a.silent)!;
  checks.push(ok("no reply yet: no outcomes row exists for a planted-silent application",
    (await db.select().from(outcomes).where(eq(outcomes.applicationId, silentOne.id))).length === 0, 0, 0));
  checks.push(ok("no reply yet: the same application reads as derived no_response, not stored",
    resolveApplication({ submittedAt: silentOne.submittedAt, outcomes: [] }, NOW).state === "no_response", "no_response", "no_response"));

  const ledger = await listOutcomeLedger(db, first, { limit: 200 });
  const countKind = (kinds: string[]) => ledger.filter((e) => kinds.includes(e.kind)).length;
  checks.push(ok("ledger: exactly the smoke trail's person actions (2 maybes applied)",
    countKind(["maybe_applied"]) === built.smoke.maybeApplied / userIds.length, countKind(["maybe_applied"]), built.smoke.maybeApplied / userIds.length));
  checks.push(ok("ledger: exactly the smoke trail's submitted events",
    countKind(["submitted"]) === built.smoke.submitted / userIds.length, countKind(["submitted"]), built.smoke.submitted / userIds.length));
  checks.push(ok("ledger: sent events only where the send is trusted (the person's word counts)",
    countKind(["sent"]) === built.smoke.sent / userIds.length, countKind(["sent"]), built.smoke.sent / userIds.length));
  const mailInLedger = ledger.filter((e) => e.source === "mail").map((e) => e.kind).sort();
  checks.push(ok("ledger: mail outcomes appear in the merged timeline as mail (interview present, none lost)",
    mailInLedger.includes("interview") && mailInLedger.length === built.apps.filter((a) => a.userId === first && a.outcome != null).length + smokePerUser,
    { mailKinds: mailInLedger.slice(0, 4), total: mailInLedger.length },
    { expected: built.apps.filter((a) => a.userId === first && a.outcome != null).length + smokePerUser }));

// -- aggregates on person 1: recovered planted rates, settled denominator, window, gates
  const pooled = await pooledConversionCounts(db, { now: NOW, days: 0 });
  // -- aggregates on person 1: recovered planted rates, settled denominator, window, gates
  const report = await conversionSegments(db, first, { now: NOW, days: 0, pooled });

  const plantedRate = (f: (a: Seed) => boolean) => {
    const mine = built.apps.filter((a) => a.userId === first && f(a));
    return mine.reduce((sum, a) => sum + a.planted, 0) / mine.length;
  };
  for (const s of SOURCES) {
    const segment = report.bySource.find((r) => r.key === s)!;
    const want = plantedRate((a) => a.source === s && isSettled(a));
    checks.push(ok(`segments: ${s} recovered its planted interview rate (+-0.035)`,
      segment.interviewRate != null && Math.abs(segment.interviewRate - want) <= 0.035,
      { observed: segment.interviewRate, planted: Number(want.toFixed(4)) }, want));
  }
  const greenhouse = report.bySource.find((r) => r.key === "greenhouse")!.interviewRate!;
  const lever = report.bySource.find((r) => r.key === "lever")!.interviewRate!;
  checks.push(ok("segments: the planted source gap survives (greenhouse well above lever)", greenhouse - lever > 0.05, { greenhouse, lever }, "gap > 0.05"));
  checks.push(ok("segments: settled denominator = cohort settled + the smoke applications their reply settled, pending = the fresh cohort",
    report.overall.settled === built.apps.filter((a) => a.userId === first && isSettled(a)).length + smokePerUser
    && report.overall.pending === built.apps.filter((a) => a.userId === first && !isSettled(a)).length,
    { settled: report.overall.settled, pending: report.overall.pending },
    { settled: built.apps.filter((a) => a.userId === first && isSettled(a)).length + smokePerUser, pending: PLANTED.freshCount }));
  checks.push(ok("segments: settled applications all show as interviewed/replied/no_response counts",
    report.overall.settled === report.overall.responses + report.overall.noResponse, report.overall, "settled == responses + noResponse"));

  const byEmphasis = Object.fromEntries(report.byEmphasis.map((r) => [r.group!, r]));
  const emphasisMap = await emphasisOfApplications(db, built.apps.map((a) => a.id));
  const mismatches = built.apps.filter((a) => emphasisMap.get(a.id) !== a.emphasis).length;
  checks.push(ok("emphasis: the reader agrees with the planted tailoring reports (0 mismatches)", mismatches === 0, mismatches, 0));
  const kept = byEmphasis.kept!;
  checks.push(ok("segments: kept emphasis recovered its planted lift (+-0.04)",
    Math.abs(kept.interviewRate! - plantedRate((a) => isSettled(a) && a.emphasis === "kept")) <= 0.04,
    { observed: kept.interviewRate, planted: Number(plantedRate((a) => isSettled(a) && a.emphasis === "kept").toFixed(4)) }, kept.interviewRate));
  checks.push(ok("segments: kept beats off by roughly the planted multiplier ratio",
    kept.interviewRate! > byEmphasis.off!.interviewRate! && kept.interviewRate! / byEmphasis.off!.interviewRate! > 1.4,
    { kept: kept.interviewRate, off: byEmphasis.off!.interviewRate }, "ratio > 1.4"));
  checks.push(ok("segments: all three role families appear with counts",
    report.byRoleFamily.length === 3 && report.byRoleFamily.every((r) => r.applications > 0), report.byRoleFamily.map((r) => r.key), 3));

  // -- window
  const week = await conversionSegments(db, first, { now: NOW, days: 7, pooled });
  checks.push(ok("window: days=7 sees only the fresh cohort and the fresh smoke applications",
    week.overall.applications === PLANTED.freshCount + smokePerUser, week.overall.applications, PLANTED.freshCount + smokePerUser));
  checks.push(ok("window: the fresh cohort settles nothing (counts only)",
    week.overall.smallSample && week.overall.responseRate === null, { smallSample: week.overall.smallSample, responseRate: week.overall.responseRate }, "counts only"));
  try { await conversionSegments(db, first, { now: NOW, days: 45 }); checks.push(ok("window: an off-list size is refused", false, "accepted", "thrown")); }
  catch (e) { checks.push(ok("window: an off-list size is refused", /days: one of/.test(String(e)), String((e as Error).message).slice(0, 30), "days: one of...")); }

  // -- posteriors
  const ghSegment = report.bySource.find((r) => r.key === "greenhouse")!;
  const post = ghSegment.posterior!;
  const pool = pooled.bySource.get("greenhouse")!;
  const p0 = (PRIOR_STRENGTH * COLD_START_RATE + pool.interviews) / (PRIOR_STRENGTH + pool.k);
  const alpha = PRIOR_STRENGTH * p0 + ghSegment.interviews;
  const beta = PRIOR_STRENGTH * (1 - p0) + ghSegment.settled - ghSegment.interviews;
  checks.push(ok("posterior: mean follows the documented formula with the pooled prior it selected",
    Math.abs(post.mean - alpha / (alpha + beta)) < 1e-12, { mean: post.mean, expected: alpha / (alpha + beta), prior: post.prior }, alpha / (alpha + beta)));
  checks.push(ok(`posterior: the pooled prior is used (pool k = ${pool.k} >= ${POOLED_MIN})`, post.prior === "pooled" && pool.k >= POOLED_MIN, { prior: post.prior, poolK: pool.k }, POOLED_MIN));
  const mass = betaCdf(post.interval[1]!, alpha, beta) - betaCdf(post.interval[0]!, alpha, beta);
  checks.push(ok("posterior: the interval holds ~90% of the posterior's mass", Math.abs(mass - 0.9) < 1e-6, Number(mass.toFixed(8)), 0.9));
  const gateRows = [...report.bySource, ...report.byRoleFamily, ...report.byEmphasis];
  const gateRule = (r: SegmentRow) => {
    const p = r.posterior!;
    const width = p.interval[1]! - p.interval[0]!;
    return p.k === 0 ? p.gate === "prior" : p.gate === (width <= 0.1 ? "measured" : "provisional");
  };
  checks.push(ok(`posterior: every segment's gate follows its own interval and k (${gateRows.length} rows)`,
    gateRows.every(gateRule), gateRows.filter((r) => !gateRule(r)).map((r) => r.key), "none"));
  checks.push(ok("posterior: the whole-person bucket (k ~ 164) clears the confidence gate; the fresh window's settled two stay provisional",
    report.overall.posterior!.gate === "measured" && week.overall.posterior!.gate === "provisional",
    { overall: report.overall.posterior!.gate, week: week.overall.posterior!.gate }, "overall measured, week provisional"));

  const cold = posteriorFor(0, 0);
  checks.push(ok("posterior: k=0 is exactly the cold-start prior, gate prior", cold.mean === COLD_START_RATE && cold.gate === "prior", { mean: cold.mean, gate: cold.gate }, COLD_START_RATE));
  const pooledPriorForEmpty = pooled.bySource.get("lever")!.k >= POOLED_MIN
    ? (PRIOR_STRENGTH * ((PRIOR_STRENGTH * COLD_START_RATE + pooled.bySource.get("lever")!.interviews) / (PRIOR_STRENGTH + pooled.bySource.get("lever")!.k)) + 0) / PRIOR_STRENGTH
    : COLD_START_RATE;
  const emptyUser = posteriorFor(0, 0, pooled.bySource.get("lever")!);
  checks.push(ok("posterior: a bucket this person never acted in reads the pooled prior, labelled as one",
    emptyUser.gate === "prior" && Math.abs(emptyUser.mean - pooledPriorForEmpty) < 1e-12,
    { gate: emptyUser.gate, mean: emptyUser.mean }, pooledPriorForEmpty));

  return {
    generatedAt: new Date().toISOString(),
    deterministicAt: NOW.toISOString(),
    seed: SEED,
    cost: "$0.00 (no provider calls)",
    world: {
      users: userIds.length, applications: built.apps.length,
      settled: built.apps.filter((a) => isSettled(a)).length, pending: built.apps.length - built.apps.filter((a) => isSettled(a)).length,
      plantedSignals: built.mail.planted,
    },
    planted: PLANTED,
    smoke: built.smoke,
    mail: built.mail,
    pooled: {
      overall: pooled.overall,
      bySource: Object.fromEntries(SOURCES.map((s) => [s, pooled.bySource.get(s) ?? { k: 0, interviews: 0 }])),
      byEmphasis: Object.fromEntries(EMPHASIS.map((e) => [e, pooled.byEmphasis.get(e) ?? { k: 0, interviews: 0 }])),
    },
    segments: {
      windowDays: report.windowDays,
      overall: shortOf(report.overall),
      bySource: SOURCES.map((s) => shortOf(report.bySource.find((r) => r.key === s)!)),
      byRoleFamily: report.byRoleFamily.map((r) => shortOf(r)),
      byEmphasis: EMPHASIS.map((e) => shortOf(byEmphasis[e]!)),
      weekOverall: shortOf(week.overall),
    },
    checks,
    passed: checks.every((c) => c.pass),
  };
}

// ---- main: two passes, deterministic ----------------------------------------------------------------------------------

const run = async (pass: number) => {
  const pgliteDir = path.join(process.env.PGLITE_TMP ?? "/tmp", `outcome-bench-${pass}-${Date.now()}`);
  const handle = await connect({ pgliteDir });
  await migrate(handle);
  try {
    const built = await buildWorld(handle.db);
    const measured = await measure(handle.db, built);
    return measured;
  } finally { await handle.close(); }
};

const firstRun = await run(1);
const secondRun = await run(2);
const withoutTimestamp = (r: object) => JSON.stringify(r, (k, v) => {
  if (k === "generatedAt" || k === "id" || k.endsWith("Id") || k.endsWith("Ids")) return undefined;
  return v;
});
const deterministic = withoutTimestamp(firstRun) === withoutTimestamp(secondRun);

const out = { ...firstRun, determinism: { rerunMatches: deterministic } };
mkdirSync(path.dirname(resultPath), { recursive: true });
writeFileSync(resultPath, `${JSON.stringify(out, null, 2)}\n`);

const line = (r: SegmentRow) => {
  const rate = r.interviewRate == null ? "-" : `${(r.interviewRate * 100).toFixed(1)}%`;
  const post = r.posterior ? `${(r.posterior.mean * 100).toFixed(1)}% [${(r.posterior.interval[0]! * 100).toFixed(1)}-${(r.posterior.interval[1]! * 100).toFixed(1)}] ${r.posterior.gate}` : "-";
  const name = r.group ? `${r.key} (${r.group})` : r.key;
  return `| ${name} | ${r.applications} | ${r.settled} | ${r.interviews} | ${rate} | ${post} |`;
};
const md = [
  `# Outcome-engine smoke benchmark: results (${TAG})`, "",
  "Generated by `scripts/eval/outcome-engine-bench.mts` (tables below are printed by the script too); seed "
  + `${SEED}, deterministic, $0.00. Full numbers: scripts/eval/results/outcome-` + TAG + ".json. The measurements and"
  + " what they say are written up in the main benchmark doc (docs/eval/outcome-run1.md); this file holds run output.", "",
  "## Person 1's segments, all time (all data synthetic; rates over settled applications)", "",
  "| group | apps | settled | interviews | interview rate | posterior mean (90% CI), gate |",
  "|---|--:|--:|--:|--:|--|",
  ...firstRun.segments.bySource.filter((x): x is NonNullable<typeof x> => x != null).map((x) => ({ ...x, key: `source: ${x.key}` })).map(line),
  ...firstRun.segments.byRoleFamily.map((x) => ({ ...x, key: `family: ${x.key}` })).map(line),
  ...firstRun.segments.byEmphasis.map((x) => line(x)), "",
  `Checks: ${firstRun.checks.filter((c) => c.pass).length}/${firstRun.checks.length} passed. Determinism: ${deterministic ? "the rerun matched bit for bit" : "RERUN MISMATCH"}.`,
  "", "### Smoke trail through the real pipeline", "",
  `- person actions captured: ${firstRun.smoke.maybeApplied} maybe_applied across 3 persons`,
  `- pipeline events captured: ${firstRun.smoke.submitted} submitted, ${firstRun.smoke.sent} sent (the person's marked-as-sent word)`,
  `- mail through the fixture MailSource: ${firstRun.mail.recorded} recorded of ${firstRun.mail.planted} planted, ${firstRun.mail.secondSyncRecorded} on the idempotence pass`,
].join("\n");
mkdirSync(path.dirname(docPath), { recursive: true });
writeFileSync(docPath, `${md}\n`);

if (!out.passed || !deterministic) {
  console.error("FAILED CHECKS:", out.checks.filter((c) => !c.pass));
  process.exitCode = 1;
}
console.log(out.passed && deterministic
  ? `PASS: ${firstRun.checks.filter((c) => c.pass).length}/${firstRun.checks.length} checks, deterministic; results at scripts/eval/results/outcome-${TAG}.json`
  : `FAIL: see scripts/eval/results/outcome-${TAG}.json`);
