/*
 * Inventory engine benchmark: one bounded run of the own fleet-scale feed poller on a throwaway PGlite database
 * (DATABASE_URL is ignored on purpose — production data is never touched). It measures the flywheel end to end:
 *
 *   registry seeding  — the curated registry is seeded, then the hint sources are loaded (the aggregator slug lists,
 *                       Workable's customer-wide XML feed, the free public job APIs) and due hint names resolved;
 *   verification      — board candidates are read against their live feeds and promoted at PROMOTE_BAR;
 *   polling           — the boards verification promoted are read with `pollBoard` (upsert, closing, probation), the
 *                       job sweeper runs once, satisfying the freshness rules;
 *   reporting         — postings/day throughput, freshness histogram, per-platform counts, registry growth per source
 *                       and the storage cost of the pool.
 *
 *   npx tsx scripts/eval/inventory-bench.mts --db <pglite dir> [--out scripts/eval/results/inventory-run1.json]
 *        [--verify-limit 40] [--poll-limit 30] [--gap 500] [--resolve 25] [--sources hint:a,hint:b]
 *        [--skip-workable] [--skip-sweep] [--all-sources]
 *
 * Caps keep the first runs small; the fleet grows when the numbers hold. No model key, nothing submitted: the run only
 * reads public feeds politely (our User-Agent, robots.txt, gaps between reads).
 */
import { readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CANDIDATE_SOURCES, DISCOVERY_ATS, HINT_SOURCES, HostBackoff, loadCandidates, pollBoard,
  resolveHintNames, seedCompanies, sweepStaleJobs, verifyCandidates, politeDownload,
} from "@norinote/ingest";
import { companies, connect, eq, hintCompanies, jobs, migrate, sql } from "@norinote/db";
import { targetFamilyOf } from "@norinote/match";

const args = process.argv.slice(2);
const value = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name: string) => args.includes(`--${name}`);
const dbArg = value("db");
if (!dbArg) {
  console.error("usage: npx tsx scripts/eval/inventory-bench.mts --db <pglite dir> [--out results.json] [--verify-limit n] [--poll-limit n] [--gap ms] [--resolve n] [--sources a,b] [--skip-workable] [--skip-sweep] [--all-sources]");
  process.exit(2);
}
const dbDir = path.resolve(dbArg);
if (/norinote-cov|norinote-eval/i.test(dbDir) || dbDir === path.resolve("data/pglite") || dbDir === path.resolve(".")) {
  console.error(`refusing to write to ${dbDir}: choose a throwaway folder; production data is never touched`);
  process.exit(2);
}

const verifyLimit = Number(value("verify-limit") ?? 40);
const pollLimit = Number(value("poll-limit") ?? 30);
const gapMs = Number(value("gap") ?? 500);
const resolveLimit = Number(value("resolve") ?? 25);
if (flag("skip-workable")) process.env.HINTS_WORKABLE_RESOLVE = "0";
else process.env.HINTS_WORKABLE_RESOLVE = String(Number(value("workable-resolve") ?? 25));

const runStarted = Date.now();
const at = (label: string) => console.log(`[${((Date.now() - runStarted) / 1000).toFixed(1)}s] ${label}`);

const handle = await connect({ url: undefined, pgliteDir: dbDir });
const db = handle.db;
const now = () => new Date();

try {
  await migrate(handle);
  at("database ready");

  // ----- 1. Registry seeding --------------------------------------------------------------------------------------------
  const curated = await seedCompanies(db);
  at(`curated registry seeded: ${curated.inserted} boards (blocklisted while seeding: ${curated.markedBlocked})`);

  let sources: readonly typeof CANDIDATE_SOURCES[number][] = HINT_SOURCES;
  if (flag("all-sources")) sources = CANDIDATE_SOURCES.filter((s) => s.id !== "user" && s.id !== "aggregator:treg");
  if (value("sources")) {
    const wanted = new Set(value("sources")!.split(",").map((s) => s.trim()));
    sources = sources.filter((s) => wanted.has(s.id));
  }
  const seedStarted = Date.now();
  const loadReport = await loadCandidates(db, sources, { download: politeDownload({ fetch, gapMs: 250 }), env: process.env, fetch });
  const perSource = loadReport.map((r) => ({
    source: r.source, listed: r.listed, added: r.added, alreadyKnown: r.alreadyKnown,
    skipped: r.skipped, namesSaved: r.namesSaved, error: r.error, disabled: r.disabled,
  }));
  at(`hint sources loaded: ${perSource.reduce((n, r) => n + r.added, 0)} new candidates in ${((Date.now() - seedStarted) / 1000).toFixed(0)}s`);

  const resolveStarted = Date.now();
  const resolved = resolveLimit > 0 ? await resolveHintNames(db, { limit: resolveLimit, now }) : null;
  at(`hint names resolved: ${resolved?.found ?? 0} found, ${resolved?.known ?? 0} known, ${resolved?.failed ?? 0} failed in ${((Date.now() - resolveStarted) / 1000).toFixed(0)}s`);

  // ----- 2. Verification: a posting enters the catalog only off a clean live read ---------------------------------------
  let verified: Awaited<ReturnType<typeof verifyCandidates>> = [];
  if (verifyLimit > 0) {
    const started = Date.now();
    verified = await verifyCandidates(db, {
      classify: targetFamilyOf, now, gapMs, limit: verifyLimit, atsTypes: DISCOVERY_ATS, fetch,
      onBoard: (b) => at(`  verified ${b.atsType}:${b.token} -> ${b.outcome}${b.score ? ` (score ${b.score.score})` : ""}`),
    });
    at(`verified ${verified.length} candidates in ${((Date.now() - started) / 1000).toFixed(0)}s: ${JSON.stringify(counterOf(verified))}`);
  }

  // ----- 3. Polling the boards that entered the registry ----------------------------------------------------------------------------
  // Every board a run's seeding put into the registry gets read (the poller polls the whole registry too); the
  // sources stay separated in the registry section above, so growth and throughput stay attributable.
  const promoted = await db.select().from(companies)
    .where(sql`(${companies.discoveredVia} like 'hint:%' or ${companies.discoveredVia} like 'seed:%') and ${companies.status} = 'active' and ${companies.blocked} = false`)
    .orderBy(sql`${companies.priority} desc, ${companies.id} asc`)
    .limit(pollLimit);
  const backoff = new HostBackoff(8);
  const perAts: Record<string, { boards: number; listed: number; added: number; updated: number; closed: number }> = {};
  const totals = { listed: 0, added: 0, updated: 0, closed: 0, trimmed: 0, notFound: 0, incomplete: 0 };
  let boardsPolled = 0;
  const pollStarted = Date.now();
  for (const company of promoted) {
    try {
      const result = await pollBoard(db, { atsType: company.atsType, token: company.atsToken }, { backoff, now: now() });
      boardsPolled++;
      const info = (perAts[company.atsType] ??= { boards: 0, listed: 0, added: 0, updated: 0, closed: 0 });
      for (const [key, n] of Object.entries({ boards: 1, listed: result.total, added: result.added, updated: result.updated, closed: result.closed })) info[key] = (info[key] ?? 0) + n;
      totals.listed += result.total; totals.added += result.added; totals.updated += result.updated; totals.closed += result.closed;
      totals.trimmed += result.trimmed;
      if (result.notFound) totals.notFound++;
      if (!result.complete) totals.incomplete++;
      at(`  polled ${company.atsType}:${company.atsToken} -> +${result.added} new of ${result.total}`);
    } catch (err) {
      at(`  ${company.atsType}:${company.atsToken} failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  const pollMinutes = Math.max(0.1, (Date.now() - pollStarted) / 60_000);
  const [velocity] = await db.select({ n: sql<number>`count(*)::int` }).from(jobs)
    .where(sql`${jobs.closedAt} is null and coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) > now() - interval '24 hours'`);

  // ----- 4. The sweeper: the lean-storage rules the fleet's first haul meets immediately --------------------------------
  let swept: Awaited<ReturnType<typeof sweepStaleJobs>> | null = null;
  if (!flag("skip-sweep")) {
    try {
      swept = await sweepStaleJobs(db, { now: now(), batchSize: 500 });
      at(`sweeper: ${swept.jobs} jobs past their window trimmed (nothing references them here)`);
    } catch (err) {
      at(`sweeper skipped: ${err instanceof Error ? err.message : err}`);
    }
  }

  // ----- 5. Report ------------------------------------------------------------------------------------------------------
  const freshness = await db.select({
    bucket: sql<string>`case
      when coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) > now() - interval '24 hours' then '0-24h'
      when coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) > now() - interval '72 hours' then '24-72h'
      when coalesce(${jobs.postedAt}, ${jobs.firstSeenAt}) > now() - interval '7 days' then '3-7d'
      else 'older' end`,
    us: jobs.us,
    hasText: sql<boolean>`${jobs.descriptionText} <> ''`,
    n: sql<number>`count(*)::int`,
  }).from(jobs).groupBy(sql`1, 2, 3`);

  const byPlatform = await db.select({ atsType: jobs.atsType, postings: sql<number>`count(*)::int` })
    .from(companies).innerJoin(jobs, eq(jobs.companyId, companies.id))
    .groupBy(jobs.atsType);

  const registryByStatus = await db.select({ status: companies.status, via: companies.discoveredVia, n: sql<number>`count(*)::int` })
    .from(companies).groupBy(companies.status, companies.discoveredVia);
  const hintRows = await db.select({
    source: sql<string>`(${hintCompanies.sources})[1]`, status: hintCompanies.status, n: sql<number>`count(*)::int`,
  }).from(hintCompanies).groupBy(sql`1, 2`);

  const [storage] = await db.select({
    jobRows: sql<number>`count(*)::int`,
    jobsBytes: sql<number>`pg_total_relation_size('jobs')::float8`,
    textBytes: sql<number>`coalesce(sum(octet_length(${jobs.descriptionText})), 0)::float8`,
  }).from(jobs);
  const candidatesBytes = await db.select({ bytes: sql<number>`pg_total_relation_size('board_candidates')::float8` }).from(companies).limit(1);
  const dbDirBytes = dirSize(dbDir);

  const report = {
    ranAt: new Date().toISOString(),
    caps: { verifyLimit, pollLimit, gapMs, hintNameResolve: resolveLimit, workableResolve: process.env.HINTS_WORKABLE_RESOLVE },
    registry: {
      curated: curated.inserted,
      hintSources: perSource,
      namesResolved: resolved,
      verifiedOutcomes: counterOf(verified),
      verifiedBoards: verified.map((b) => ({ atsType: b.atsType, token: b.token, outcome: b.outcome, score: b.score?.score ?? null })),
      companiesByStatus: registryByStatus,
      hintNamesBySource: hintRows,
    },
    polling: {
      boards: boardsPolled,
      ...totals,
      addedPerMinute: Math.round(totals.added / pollMinutes),
      postingsNewIn24h: velocity?.n ?? 0,
    },
    perPlatform: byPlatform,
    freshnessBuckets: freshness.map((r) => ({ bucket: r.bucket, us: r.us, hasText: r.hasText, count: r.n })),
    sweeper: swept,
    storage: {
      databaseDirBytes: dbDirBytes,
      jobsTableBytes: Math.round(storage?.jobsBytes ?? 0),
      candidatesTableBytes: Math.round(candidatesBytes[0]?.bytes ?? 0),
      jobRows: storage?.jobRows ?? 0,
      descriptionBytes: Math.round(storage?.textBytes ?? 0),
      bytesPerJobRow: storage?.jobRows ? Math.round((storage.jobsBytes ?? 0) / storage.jobRows) : 0,
      projectedPer1MJobs: storage?.jobRows ? Math.round(((storage.jobsBytes ?? 0) / storage.jobRows) * 1_000_000) : 0,
    },
    wallSeconds: Math.round((Date.now() - runStarted) / 1000),
  };

  const out = path.resolve(value("out") ?? "scripts/eval/results/inventory-run1.json");
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  at(`results written to ${out}`);

  console.log("\n--- summary ---");
  console.log(`registry: ${curated.inserted} curated + ${perSource.reduce((n, r) => n + r.added, 0)} hint candidates added, ${verified.filter((b) => b.outcome === "promoted").length} boards verified and promoted`);
  console.log(`hint names filed: ${perSource.reduce((n, r) => n + (r.namesSaved ?? 0), 0)}, resolved: ${resolved?.found ?? 0} found / ${resolved?.known ?? 0} known`);
  console.log(`polled ${boardsPolled} boards: ${totals.listed} postings listed, ${totals.added} new (${report!.polling!.addedPerMinute}/min of run), ${velocity?.n ?? 0} dated last 24h`);
  console.log(`freshness: ${freshnessSummary(freshness)}`);
  console.log(`storage: ${(dbDirBytes / 1_000_000).toFixed(1)} MB pool, ${report.storage.bytesPerJobRow} B/job, x1M >= ${(report.storage.projectedPer1MJobs / 1_000_000).toFixed(1)} GB`);
} finally {
  await handle.close();
}

function counterOf(rows: readonly { outcome: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.outcome] = (out[r.outcome] ?? 0) + 1;
  return out;
}

function freshnessSummary(buckets: { bucket: string; us: boolean; hasText: boolean; n: number }[]): string {
  const per: Record<string, number> = {};
  for (const b of buckets) per[b.bucket] = (per[b.bucket] ?? 0) + b.n;
  return Object.entries(per).map(([k, v]) => `${k}=${v}`).join(", ");
}

function dirSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(p);
    else if (entry.isFile()) total += statSync(p).size;
  }
  return total;
}
