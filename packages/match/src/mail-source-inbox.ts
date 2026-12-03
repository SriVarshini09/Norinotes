/**
 * The owned-inbox MailSource provider: the real mail branch of the outcome engine, riding on the inbox the product already
 * owns (docs/outcomes.md, docs/inbox.md). The person's employer replies reach Norinote through their own mail: a filter in
 * their mailbox forwards ATS and company mail to their Norinote address, it arrives like any inbound mail (`storeInbound`),
 * and this provider reads what was stored - no OAuth, no tokens, nothing else in their mailbox.
 *
 * Mapping is matched by headers, keyed on what was stamped on the application at submission (`applications.reply_addresses`:
 * the submitted-from address and the person's Norinote inbox address) against the recipient headers kept on the message
 * (`meta.recipients`). A message the inbox already linked to an application yields it directly (arrivals that link on the
 * spot record their outcome themselves; this provider is the catch-up pass, so a message is never recorded twice). A
 * message that arrived unlinked is mapped with the inbox's own linker (`linkApplication`), which now counts the recipient
 * keys as evidence, and only then under the same trust rule (`speaksForApplication`): a forwarded rejection text that
 * cannot be tied to the company or its job system stays unclassified - nothing is invented.
 *
 * Writing goes through `syncMailSignals`, the seam's one writer, exactly as in the fixture world: submitted applications
 * only, one outcome per application and kind, the first of a kind wins, a kind the person removed is never brought back,
 * and "no reply yet" is never stored. Where `syncInboxOutcomes` reaches the same rows from the linked message, it attaches
 * this provider's rows their message ids on its next pass.
 */
import { and, asc, eq, gte, inboxMessages, inArray, type Db } from "@norinote/db";
import { INBOX_OUTCOME_KINDS } from "@norinote/shared";
import { linkApplication, loadCandidates, speaksForApplication, type InboxMeta } from "@norinote/inbox";
import { FROM_INBOX } from "./outcomes.js";
import type { MailSignal, MailSource } from "./mail-source.js";

/** How far back the provider reads: the inbox's own link window (loadCandidates, LINK_WINDOW_DAYS). */
export const MAIL_SIGNAL_WINDOW_DAYS = 120;

/**
 * The provider for one person: employer replies that arrived at their Norinote address, mapped to their submitted
 * applications. Read-only; every write happens in `syncMailSignals`.
 */
export function ownedInboxMailSource(db: Db, userId: string): MailSource {
  return { name: "owned-inbox", listSignals: () => signalsFromOwnedInbox(db, userId) };
}

async function signalsFromOwnedInbox(db: Db, userId: string): Promise<MailSignal[]> {
  const now = new Date();
  const since = new Date(now.getTime() - MAIL_SIGNAL_WINDOW_DAYS * 86_400_000);
  const rows = await db.select({
    id: inboxMessages.id, applicationId: inboxMessages.applicationId, kind: inboxMessages.kind,
    fromAddress: inboxMessages.fromAddress, subject: inboxMessages.subject, body: inboxMessages.body,
    receivedAt: inboxMessages.receivedAt, meta: inboxMessages.meta,
  }).from(inboxMessages)
    .where(and(eq(inboxMessages.userId, userId), gte(inboxMessages.receivedAt, since), inArray(inboxMessages.kind, [...INBOX_OUTCOME_KINDS])))
    .orderBy(asc(inboxMessages.receivedAt));
  const out: MailSignal[] = [];

  // Messages the inbox already linked: the arrival kept them only when trusted, so the meta checks are the gate. A tie
  // the linker reported ambiguous is left alone: mail that pointed equally at two applications is not evidence for one.
  for (const r of rows) {
    const meta = (r.meta ?? {}) as InboxMeta;
    if (meta.spam) continue;
    if (r.applicationId && meta.trusted && !meta.link?.ambiguous) out.push({ applicationId: r.applicationId, kind: FROM_INBOX[r.kind]!, at: r.receivedAt });
  }

  // Messages that arrived unlinked: map them now, against the applications and their reply keys as they stand.
  const unlinked = rows.filter((r) => {
    const meta = (r.meta ?? {}) as InboxMeta;
    return !r.applicationId && !meta.spam;
  });
  if (!unlinked.length) return out;
  const candidates = await loadCandidates(db, userId, now);
  for (const r of unlinked) {
    const meta = (r.meta ?? {}) as InboxMeta;
    const mail = { from: r.fromAddress, fromName: meta.fromName ?? "", subject: r.subject, text: r.body, to: meta.recipients ?? [] };
    const linked = linkApplication(candidates, mail, r.kind);
    if (!linked.app || linked.ambiguous) continue;
    if (!speaksForApplication({ address: r.fromAddress, name: mail.fromName }, linked.app)) continue;
    out.push({ applicationId: linked.app.id, kind: FROM_INBOX[r.kind]!, at: r.receivedAt });
  }
  return out;
}
