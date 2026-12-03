/**
 * The outcome engine's event ledger (Layer 3 of the flywheel, PRE-70): every person-visible signal about an application
 * or shortlist row, appended as it happens. See docs/outcomes.md.
 *
 * - **Person actions**: an Apply or Skip on a maybe-queue row (`maybe_applied`, `maybe_skipped`) and any other dismissal
 *   of a shortlist row (`dismissed`). The shortlist row's own status stays what the decision reads; the ledger is the
 *   durable memory, because a later promotion or rebuild rewrites the row and loses what the person did.
 * - **Pipeline events**: `submitted` (the machine reached `submitted`, whoever said so), `sent` (the send is trusted to
 *   have reached the employer: the submit step read the employer's own confirmation (`data.confirmed` in runner.ts), or
 *   the person's own word, marked as sent), `captcha_needs_you` (the form parked for the person at a captcha or an
 *   account wall) and `cancelled` ("Cancelled by you", a single cancel or a batch Stop).
 * - **Mail-derived signals** are not events here: they live in `outcomes`, which owns one-per-application-and-kind,
 *   corrections and removals (see basics of outcomes.ts). The aggregates read both tables.
 * - "No reply yet" is never stored, here or in `outcomes`: a submitted application with no outcome is derived as
 *   "no response" 30 days after submission, on read.
 *
 * Recording is append-only and fail-open is not an option: the ledger must not break the pipeline it observes, so only
 * `recordOutcomeEvent` writes and every caller lets the insert fail loudly (tests cover the happy path; the only failure
 * mode left is a missing migration, which the gate catches).
 */
import { and, applications, companies, desc, eq, inArray, isNull, jobs, outcomeEvents, outcomes, shortlist, sql, type Db } from "@norinote/db";

export const OUTCOME_EVENT_KINDS = [
  "maybe_applied", "maybe_skipped", "dismissed", "submitted", "sent", "captcha_needs_you", "cancelled",
] as const;
export type OutcomeEventKind = (typeof OUTCOME_EVENT_KINDS)[number];

export const OUTCOME_EVENT_SOURCES = ["person", "pipeline"] as const;
export type OutcomeEventSource = (typeof OUTCOME_EVENT_SOURCES)[number];

export type OutcomeEventRow = typeof outcomeEvents.$inferSelect;

/** The error an application carries when the person cancelled it (same words in routes/applications.ts and batch.ts). */
const CANCELLED_ERROR = "Cancelled by you";

export type RecordEvent = {
  userId: string;
  jobId: string;
  applicationId?: string | null;
  kind: OutcomeEventKind;
  at?: Date;
  source?: OutcomeEventSource;
  data?: Record<string, unknown>;
};

/** Append one event. Nothing dedupes it: pipeline events fire once per real transition, person actions once per action. */
export async function recordOutcomeEvent(db: Db, ev: RecordEvent): Promise<void> {
  await db.insert(outcomeEvents).values({
    userId: ev.userId, jobId: ev.jobId, applicationId: ev.applicationId ?? null,
    kind: ev.kind, at: ev.at ?? new Date(), source: ev.source ?? (ev.kind.startsWith("maybe_") || ev.kind === "dismissed" ? "person" : "pipeline"),
    data: ev.data ?? {},
  });
}

/** One application's events, newest first (for the tracker and the event endpoint). */
export async function listApplicationEvents(db: Db, applicationId: string): Promise<OutcomeEventRow[]> {
  return db.select().from(outcomeEvents).where(eq(outcomeEvents.applicationId, applicationId)).orderBy(desc(outcomeEvents.at));
}

/**
 * Deciding, from one successful state-machine transition, which pipeline event (if any) the ledger records. Pure so the
 * table in docs/outcomes.md can be pinned by a test. `confirmed` is the submit step's own receipt mark (`data.confirmed`
 * in runner.ts): the employer's page said so. A person's "marked as sent" is `by: "user"` with `markedSent` in data.
 */
export function pipelineEventsForTransition(args: {
  from: string;
  to: string;
  by?: "system" | "user";
  error?: string | null;
  receipt?: Record<string, unknown> | null;
  data?: Record<string, unknown> | null;
}): { kind: OutcomeEventKind; data?: Record<string, unknown> }[] {
  if (args.to === "submitted") {
    const markedSent = args.by === "user" && (args.data?.markedSent === true || args.receipt?.markedSent === true);
    const confirmed = args.data?.confirmed === true || markedSent;
    return [{ kind: "submitted", data: { from: args.from, by: args.by ?? "system", ...(markedSent ? { markedSent: true } : {}) } },
      ...(confirmed ? [{ kind: "sent" as const, data: { by: args.by ?? "system" } }] : [])];
  }
  if (args.to === "ready_to_finish") {
    const captchaHeld = args.receipt?.captchaHeld === true;
    return [{ kind: "captcha_needs_you", data: captchaHeld ? { captchaHeld: true } : {} }];
  }
  if (args.to === "failed" && args.error === CANCELLED_ERROR) return [{ kind: "cancelled", data: {} }];
  return [];
}

/**
 * The person action an Apply/Skip on a shortlist row records, from the row's previous status: a `maybe` row going to
 * `applied` is a `maybe_applied`, to `dismissed` a `maybe_skipped`; a `new` row going to `dismissed` is a plain
 * `dismissed`. Rows the funnel never presented (`applied` already, or other statuses) record nothing.
 */
export function personActionForShortlistChange(from: string, to: "applied" | "dismissed"): OutcomeEventKind | null {
  if (from === "maybe" && to === "applied") return "maybe_applied";
  if (from === "maybe" && to === "dismissed") return "maybe_skipped";
  if (from === "new" && to === "dismissed") return "dismissed";
  return null;
}

/** Reads the person's shortlist rows for one job in the statuses an action can touch, before the action writes. */
export async function shortlistStatuses(db: Db, userId: string, jobId: string): Promise<{ id: string; status: string }[]> {
  return db.select({ id: shortlist.id, status: shortlist.status }).from(shortlist)
    .where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId), inArray(shortlist.status, ["new", "maybe"])));
}

/** The job id of an application (event rows carry it directly so aggregates need no extra join for person actions). */
export async function applicationJobId(db: Db, applicationId: string): Promise<string | null> {
  const [row] = await db.select({ jobId: applications.jobId }).from(applications).where(eq(applications.id, applicationId)).limit(1);
  return row?.jobId ?? null;
}

/** One row of the merged person-visible ledger: the event tables' person and pipeline rows plus the mail-derived
 * `outcomes` rows (which carry their own one-per-kind and correction rules). Sortable by time, newest first. */
export type LedgerEntry = {
  id: string;
  /** `person` | `pipeline` | `mail`. */
  source: OutcomeEventSource | "mail";
  kind: OutcomeEventKind | "reply" | "interview" | "rejection" | "offer";
  at: string;
  applicationId: string | null;
  jobId: string | null;
  jobTitle: string | null;
  companyName: string | null;
  data: Record<string, unknown>;
};

/** The user's ledger, newest first. Mail rows carry their `outcomes` id prefixed `o:`, event rows their own id. */
export async function listOutcomeLedger(db: Db, userId: string, opts: { limit?: number; since?: Date } = {}): Promise<LedgerEntry[]> {
  const limit = Math.min(opts.limit ?? 50, 200);
  const [events, mails] = await Promise.all([
    db.select({
      id: outcomeEvents.id, at: outcomeEvents.at, kind: outcomeEvents.kind, source: outcomeEvents.source,
      applicationId: outcomeEvents.applicationId, jobId: jobs.id, jobTitle: jobs.title, companyName: companies.name, data: outcomeEvents.data,
    }).from(outcomeEvents)
      .innerJoin(jobs, eq(jobs.id, outcomeEvents.jobId))
      .innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(eq(outcomeEvents.userId, userId)).orderBy(desc(outcomeEvents.at)).limit(limit),
    db.select({
      id: outcomes.id, at: outcomes.at, kind: outcomes.kind, source: sql`'mail'`.as("source"),
      applicationId: applications.id, jobId: jobs.id, jobTitle: jobs.title, companyName: companies.name,
    }).from(outcomes)
      .innerJoin(applications, eq(applications.id, outcomes.applicationId))
      .innerJoin(jobs, eq(jobs.id, applications.jobId))
      .innerJoin(companies, eq(companies.id, jobs.companyId))
      .where(and(eq(applications.userId, userId), isNull(outcomes.deletedAt))).orderBy(desc(outcomes.at)).limit(limit),
  ]);
  const merged: LedgerEntry[] = [
    ...events.map((e) => ({ ...e, at: e.at.toISOString(), source: e.source, data: e.data ?? {} })),
    ...mails.map((m) => ({ id: `o:${m.id}`, at: m.at.toISOString(), kind: m.kind, source: "mail" as const, applicationId: m.applicationId, jobId: m.jobId, jobTitle: m.jobTitle, companyName: m.companyName, data: {} })),
  ];
  return merged.sort((a, b) => b.at.localeCompare(a.at) || a.kind.localeCompare(b.kind) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id)).slice(0, limit);
}
