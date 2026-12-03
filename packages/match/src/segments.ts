/**
 * Conversion segments (Layer 3 of the flywheel, PRE-70; docs/outcomes.md): how submitted applications convert to
 * responses and interviews, grouped by the boarding source, the role family and the emphasis the fit-tuned render loop
 * kept (`fitLoop`'s kept-emphasis rounds are recorded in the resume's tailoring report).
 *
 * The stats themselves are the same ones docs/outcomes.md already defines (`statsOf`): settled denominator (an outcome,
 * or 30 days of silence), counts only under 5, "no reply yet" never stored - always derived on read. This module adds
 * the grouping by emphasis, the time window, and - in posterior.ts - the shrinkage that turns the same counts into an
 * estimate the flywheel can act on. Future emphasis dimensions (kept vs measured vs nothing) may grow; the keys are
 * stable: `kept`, `measured` (the loop ran and kept nothing), `off` (no loop).
 */
import { applications, eq, inArray, resumes, sql, type Db } from "@norinote/db";
import { posteriorFor, type Posterior } from "./posterior.js";
import { CHUNK, loadOutcomeHistory, resolveApplication, statsOf, type OutcomeHistoryRow, type OutcomeStats } from "./outcomes.js";

export type EmphasisGroup = "kept" | "measured" | "off";
export const EMPHASIS_GROUPS: readonly EmphasisGroup[] = ["kept", "measured", "off"];

/** The fit loop's kept emphasis for submitted applications, off the tailoring reports: `kept` when the loop's second
 * look actually scored higher and the added lines stayed on the resume, `measured` when it ran and kept nothing, `off`
 * when there was no loop (no scorer, the loop disabled, or no resume at all). An application's latest resume wins. */
export async function emphasisOfApplications(db: Db, applicationIds: readonly string[]): Promise<Map<string, EmphasisGroup>> {
  const out = new Map<string, EmphasisGroup>(applicationIds.map((id) => [id, "off" as const]));
  for (let i = 0; i < applicationIds.length; i += CHUNK) {
    const slice = applicationIds.slice(i, i + CHUNK);
    if (slice.length === 0) continue;
    const rows = await db.select({
      applicationId: applications.id,
      loop: sql<{ rounds?: unknown[]; stopReason?: string; added?: string[] } | null>`${resumes.atsChecks} -> 'tailoring' -> 'renderLoop'`,
    }).from(applications).innerJoin(resumes, eq(resumes.id, applications.resumeId)).where(inArray(applications.id, [...slice]));
    for (const r of rows) {
      const added = r.loop?.added ?? [];
      out.set(r.applicationId, r.loop == null ? "off" : added.length > 0 ? "kept" : "measured");
    }
  }
  return out;
}

export type ConversionReport = {
  /** The window the cohort was cut to, in days; null = all time. */
  windowDays: number | null;
  overall: SegmentRow;
  bySource: SegmentRow[];
  byRoleFamily: SegmentRow[];
  byEmphasis: SegmentRow[];
  minSample: number;
  noResponseDays: number;
};

export type SegmentRow = OutcomeStats & { group?: EmphasisGroup; posterior?: Posterior };

/** Cross-user settled/interview counts per bucket, the pool a pooled prior may be built from. Always labelled data:
 * the pool only ever sets a prior, never a person's estimate. */
export type PooledCounts = {
  overall: { k: number; interviews: number };
  bySource: Map<string, { k: number; interviews: number }>;
  byRoleFamily: Map<string, { k: number; interviews: number }>;
  byEmphasis: Map<EmphasisGroup, { k: number; interviews: number }>;
};

const bucket = () => ({ k: 0, interviews: 0 });
const add = (m: Map<string, { k: number; interviews: number }>, key: string, settled: boolean, interviewed: boolean) => {
  const b = m.get(key) ?? bucket();
  if (settled) { b.k++; if (interviewed) b.interviews++; }
  m.set(key, b);
};

/** The pool over every user, cut to the same window. Purely derived from `outcomes`; makes no model call. */
export async function pooledConversionCounts(db: Db, opts: { now: Date; days?: number | null }): Promise<PooledCounts> {
  const days = opts.days == null || opts.days === 0 ? null : opts.days;
  const since = days == null ? undefined : new Date(opts.now.getTime() - days * 86_400_000);
  const history = await loadOutcomeHistory(db, { since });
  const emphasis = await emphasisOfApplications(db, history.map((h) => h.applicationId));
  const out: PooledCounts = { overall: bucket(), bySource: new Map(), byRoleFamily: new Map(), byEmphasis: new Map() };
  for (const h of history) {
    const r = resolveApplication(h, opts.now);
    if (!r.settled) continue;
    out.overall.k++;
    if (r.interviewed) out.overall.interviews++;
    add(out.bySource, h.system, true, r.interviewed);
    add(out.byRoleFamily, h.roleFamily, true, r.interviewed);
    add(out.byEmphasis, emphasis.get(h.applicationId) ?? "off", true, r.interviewed);
  }
  return out;
}

type PooledDimension = "overall" | "source" | "roleFamily" | "emphasis";

const withPosterior = (stats: OutcomeStats, pooled: PooledCounts, dim: PooledDimension, group?: EmphasisGroup): SegmentRow => {
  const pool = dim === "overall" ? pooled.overall
    : dim === "source" ? (pooled.bySource.get(stats.key) ?? pooled.overall)
      : dim === "roleFamily" ? (pooled.byRoleFamily.get(stats.key) ?? pooled.overall)
        : (pooled.byEmphasis.get(group ?? "off") ?? pooled.overall);
  return { ...stats, ...(group ? { group } : {}), posterior: posteriorFor(stats.settled, stats.interviews, pool) };
};

const WINDOWS = new Set([7, 30, 90, 365]);

/**
 * The signed-in user's own conversion stats over submitted applications. `days` cuts the cohort by submission time
 * (rates still settle on their own: an application from the window can settle after it). Emphasis groups that never
 * happened are still listed, at zero, so a dashboard does not have to merge sets. Pass `pooled` (from
 * `pooledConversionCounts` over all users) to attach the beta-binomial posteriors; without it the rows are raw counts.
 */
export async function conversionSegments(db: Db, userId: string, opts: { now: Date; days?: number; pooled?: PooledCounts }): Promise<ConversionReport> {
  const days = opts.days == null || opts.days === 0 ? null : opts.days;
  if (days != null && !WINDOWS.has(days)) throw new Error(`days: one of ${[...WINDOWS].join(", ")} or 0 for all time`);
  const since = days == null ? undefined : new Date(opts.now.getTime() - days * 86_400_000);
  const history = await loadOutcomeHistory(db, { userId, since });
  const emphasis = await emphasisOfApplications(db, history.map((h) => h.applicationId));
  const pooled = opts.pooled;

  const rows = history.map((h) => ({ row: h as OutcomeHistoryRow, r: resolveApplication(h, opts.now) }));
  const group = (by: (h: OutcomeHistoryRow) => string) => {
    const buckets = new Map<string, Array<{ row: OutcomeHistoryRow; r: ReturnType<typeof resolveApplication> }>>();
    for (const x of rows) buckets.set(by(x.row), [...(buckets.get(by(x.row)) ?? []), x]);
    return [...buckets].map(([k, g]) => ({ stats: statsOf(k, g), rows: g })).sort((a, b) => b.stats.applications - a.stats.applications || a.stats.key.localeCompare(b.stats.key));
  };

  return {
    windowDays: days,
    overall: pooled ? withPosterior(statsOf("all", rows), pooled, "overall") : statsOf("all", rows),
    bySource: group((h) => h.system).map((g) => (pooled ? withPosterior(g.stats, pooled, "source") : g.stats)),
    byRoleFamily: group((h) => h.roleFamily).map((g) => (pooled ? withPosterior(g.stats, pooled, "roleFamily") : g.stats)),
    byEmphasis: EMPHASIS_GROUPS.map((group_) => {
      const inGroup = rows.filter((x) => (emphasis.get(x.row.applicationId) ?? "off") === group_);
      const stats = statsOf(group_, inGroup);
      return pooled ? withPosterior(stats, pooled, "emphasis", group_) : { ...stats, group: group_ };
    }),
    minSample: 5,
    noResponseDays: 30,
  };
}
