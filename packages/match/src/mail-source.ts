/**
 * MailSource: where mail-derived outcome signals come from (Layer 3 of the flywheel, PRE-70; docs/outcomes.md).
 *
 * The live provider is `ownedInboxMailSource` (mail-source-inbox.ts): employer replies arriving at the person's Norinote
 * address by their own mail filter, mapped to applications by headers. The connected-Gmail employer-replies watcher
 * (packages/inbox, docs/inbox.md) stays as the future OAuth provider; the seam is the same, so it slots in when the
 * person's Google OAuth client exists.
 *
 * A signal is only recorded when the application is the user's and has been submitted (by status or by a recorded
 * submission time): mail that arrives before a send is not an outcome. Recording obeys the same rules as every other
 * writer of `outcomes`: one active outcome per application and kind (the unique index), the first of a kind wins, a kind
 * the person removed is never recorded again from mail, and "no reply yet" is never stored - it is derived 30 days after
 * submission, on read.
 */
import { and, applications, eq, inArray, or, outcomes, sql, type Db } from "@norinote/db";
import { OUTCOME_KINDS, type OutcomeKind } from "./outcomes.js";

export type MailSignal = {
  applicationId: string;
  kind: OutcomeKind;
  /** When the mail was received (the outcome's `at`). Must not be in the future. */
  at: Date;
};

export interface MailSource {
  /** A stable name for logs and evals: "none", "fixture", later "gmail". */
  readonly name: string;
  /** The user's observed employer signals, oldest first. Never reads or stores anything else in the mailbox. */
  listSignals(userId: string): Promise<MailSignal[]>;
}

/** The production seam today: no mail provider configured, so the sync reads and records nothing. */
export function noMailSource(): MailSource {
  return { name: "none", listSignals: async () => [] };
}

/** A provider backed by fixture signals (tests, the smoke demo; the same call the real Gmail provider will make). */
export function fixtureMailSource(signals: readonly (MailSignal & { userId: string })[]): MailSource {
  return { name: "fixture", listSignals: async (userId) => signals.filter((s) => s.userId === userId).map(({ userId: _drop, ...rest }) => rest) };
}

export type MailSyncResult = {
  /** New `outcomes` rows written. */
  recorded: number;
  /** Signals whose application was never submitted, is not this user's, or is of a kind the application already carries. */
  skipped: number;
};

const submittedSql = () => or(eq(applications.status, "submitted"), sql`${applications.submittedAt} IS NOT NULL`);

/**
 * Applies one mail source's signals for a user to `outcomes`, idempotently. Sorted oldest first, so the earlier signal
 * of a kind wins; later ones of the same kind change nothing, exactly like a second mail of a kind from the inbox.
 */
export async function syncMailSignals(db: Db, userId: string, source: MailSource): Promise<MailSyncResult> {
  const res: MailSyncResult = { recorded: 0, skipped: 0 };
  const signals = (await source.listSignals(userId)).filter((s) => (OUTCOME_KINDS as readonly string[]).includes(s.kind));
  if (signals.length === 0) return res;
  const apps = await db.select({ id: applications.id })
    .from(applications)
    .where(and(eq(applications.userId, userId), inArray(applications.id, [...new Set(signals.map((s) => s.applicationId))]), submittedSql()));
  const submitted = new Set(apps.map((a) => a.id));
  if (submitted.size === 0) return { recorded: 0, skipped: signals.length };
  for (const s of signals.slice().sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (!submitted.has(s.applicationId)) { res.skipped++; continue; }
    // The same rule every writer of `outcomes` keeps: a kind the person removed (soft-deleted) is not recorded again
    // either, so mail never brings a corrected outcome back.
    const [existing] = await db.select({ id: outcomes.id }).from(outcomes)
      .where(and(eq(outcomes.applicationId, s.applicationId), eq(outcomes.kind, s.kind))).limit(1);
    if (existing) { res.skipped++; continue; }
    const [row] = await db.insert(outcomes).values({ applicationId: s.applicationId, kind: s.kind, at: s.at, source: "inbox" })
      .onConflictDoNothing().returning({ id: outcomes.id });
    if (row) { res.recorded++; continue; }
    // The kind is already on the application, or a concurrent sync wrote this signal first: nothing to add.
    res.skipped++;
  }
  return res;
}
