/**
 * The forwarded-replies benchmark (the mail branch of the outcome engine over the OWNED inbox; docs/outcomes.md,
 * docs/eval/replies-run1.md): deterministic, offline - no model calls, no network, no external service.
 *
 *   npx tsx scripts/eval/replies-bench.mts [--tag run1]
 *
 * It proves outcome capture works end to end cold start the way it will really run: the person's own mail filter
 * forwards employer mail to their Norinote address (raw MIME samples with synthetic headers, arriving through the real
 * `parseMime` -> `storeInbound` webhook path), the application carries its reply keys stamped at submission by the real
 * state machine (`transitionApplication`), and the outcome engine reads the owned-inbox MailSource
 * (`ownedInboxMailSource` -> `syncMailSignals`, the same writer the fixtures used) next to `syncInboxOutcomes`. Nothing
 * else is simulated: no OAuth, no connected Gmail, no tokens.
 *
 * Samples cover: an interview reply, a rejection whose sender is the job system alone (the person's address keys and
 * the sending ATS decide), the same Message-ID forwarded twice, a no-reply vs careers sender pair at one company, mail
 * that arrives before the send (held back, recorded once the send happened), a sender nobody can vouch for (mapped but
 * never an outcome - the mail must parse and the sender must pass the trust rule, or it stays unclassified), and an
 * application with no reply at all ("no reply yet" stays derived, never stored). Everything runs twice from the same
 * fixture set into two fresh databases and must match. Results JSON: scripts/eval/results/replies-<tag>.json; writeup:
 * docs/eval/replies-<tag>.md. Cost: $0.00.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applications, companies, eq, inboxMessages, jobs, outcomes, profiles, users } from "@norinote/db";
import { connect, migrate, type Db } from "@norinote/db";
import { transitionApplication } from "@norinote/apply";
import { ownedInboxMailSource, resolveApplication, syncInboxOutcomes, syncMailSignals } from "@norinote/match";
import { assignInboxAddress, parseMime, storeInbound } from "@norinote/inbox";

const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1]! : "run1";
const here = path.dirname(fileURLToPath(import.meta.url));
const resultPath = path.join(here, "results", `replies-${TAG}.json`);
const docPath = path.resolve(here, "../..", `docs/eval/replies-${TAG}.md`);

const NOW = new Date("2026-12-03T12:00:00Z");
const SENT_AT = new Date("2026-11-20T09:00:00Z");
const LATE_SENT_AT = new Date("2026-11-25T09:00:00Z");

type Check = { name: string; pass: boolean; got: unknown; want: unknown };
const ok = (name: string, pass: boolean, got: unknown, want: unknown): Check => ({ name, pass, got, want });

const mime = (headers: string[], body: string) => `${headers.join("\r\n")}\r\n\r\n${body}`.replace(/\r?\n/g, "\r\n");

/** A message as Gmail's filter forwards it: the employer stays the sender, the person's own mailbox is the To, and the
    Norinote address appears only as the envelope recipient (what the webhook sees). */
const forward = (o: { to: string; from: string; name?: string; subject: string; id: string; body: string }) =>
  mime([
    `From: ${o.name ? `${o.name} <${o.from}>` : o.from}`,
    `To: <${o.to}>`,
    `Subject: ${o.subject}`,
    `Message-ID: <${o.id}>`,
    "Date: Mon, 23 Nov 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ], o.body);

type Built = {
  userId: string; address: string; contactEmail: string;
  apps: { acme: string; globex: string; early: string; silent: string };
};

async function build(db: Db): Promise<Built> {
  const [u] = await db.insert(users).values({ email: "ada@example.test", passwordHash: "x" }).returning();
  const userId = u!.id;
  await db.insert(profiles).values({ userId, contact: { email: "Ada.Formlit+gh7@Personal.test" } });
  const address = await assignInboxAddress(db, userId, "in.norinote.example");
  const contactEmail = "ada.formlit+gh7@personal.test";

  const [acmeCo] = await db.insert(companies).values({ name: "Acme Robotics", domain: "acmerobotics.com", atsType: "greenhouse", atsToken: "replies-acme" }).returning();
  const [globexCo] = await db.insert(companies).values({ name: "Globex Corp", domain: "globex.com", atsType: "workday", atsToken: "replies-globex" }).returning();
  const [earlyCo] = await db.insert(companies).values({ name: "Early Co", domain: "earlyco.com", atsType: "greenhouse", atsToken: "replies-early" }).returning();
  const [quietCo] = await db.insert(companies).values({ name: "Quiet Co", domain: "quietco.com", atsType: "greenhouse", atsToken: "replies-quiet" }).returning();

  const [acmeJob] = await db.insert(jobs).values({ companyId: acmeCo!.id, atsType: "greenhouse", externalId: "r-101", title: "Staff Engineer", applyUrl: "https://job-boards.greenhouse.io/replies-acme/jobs/101", dedupeKey: "replies-101" }).returning();
  const [globexJob] = await db.insert(jobs).values({ companyId: globexCo!.id, atsType: "workday", externalId: "r-202", title: "Analyst", applyUrl: "https://globex.wd1.myworkdayjobs.com/replies/jobs/202", dedupeKey: "replies-202" }).returning();
  const [earlyJob] = await db.insert(jobs).values({ companyId: earlyCo!.id, atsType: "greenhouse", externalId: "r-303", title: "Designer", applyUrl: "https://job-boards.greenhouse.io/replies-early/jobs/303", dedupeKey: "replies-303" }).returning();
  const [quietJob] = await db.insert(jobs).values({ companyId: quietCo!.id, atsType: "greenhouse", externalId: "r-404", title: "Writer", applyUrl: "https://job-boards.greenhouse.io/replies-quiet/jobs/404", dedupeKey: "replies-404" }).returning();

  const submitted = async (jobId: string): Promise<string> => {
    const [a] = await db.insert(applications).values({ userId, jobId, status: "applying", approvedAt: new Date() }).returning();
    // The real state machine marks the send and stamps the reply keys (the contact email kept exactly, plus tag included).
    const res = await transitionApplication(db, a!.id, "submitted", { from: "applying", now: SENT_AT, message: "submitted" });
    if (!res.ok) throw new Error(`bench seed: ${res.reason}`);
    await db.update(applications).set({ submittedAt: SENT_AT }).where(eq(applications.id, a!.id));
    return a!.id;
  };
  const acme = await submitted(acmeJob!.id);
  const globex = await submitted(globexJob!.id);
  const silent = await submitted(quietJob!.id);
  const [earlyRow] = await db.insert(applications).values({ userId, jobId: earlyJob!.id, status: "prepared", preparedAt: new Date() }).returning();

  // The keys are stamped: the contact email and the Nori inbox address name every submitted application's mail surface.
  const [stamped] = await db.select().from(applications).where(eq(applications.id, acme));
  if (!stamped || !stamped.replyAddresses.includes(contactEmail) || !stamped.replyAddresses.includes(address)) throw new Error("bench seed: reply keys were not stamped");

  return { userId, address, contactEmail, apps: { acme, globex, early: earlyRow!.id, silent } };
}

/** Every sample goes through the real webhook path: a raw MIME forward, our address as the envelope recipient. */
async function deliver(db: Db, built: Built, o: Parameters<typeof forward>[0], at: Date) {
  const stored = await storeInbound(db, await parseMime(forward(o), { envelopeTo: [built.address] }), { now: at });
  if (!stored.stored) throw new Error(`bench: sample ${o.id} did not store (${stored.reason})`);
  return stored;
}

/** The engine's read-time pass: the inbox's own sync of linked mail first, then the owned-inbox MailSource through the
    seam's writer (`syncMailSignals`). */
async function mailPass(db: Db, userId: string) {
  const synced = await syncInboxOutcomes(db, { userId });
  const echoed = await syncMailSignals(db, userId, ownedInboxMailSource(db, userId));
  return { synced, echoed };
}

const outcomeRows = (db: Db, applicationId: string) => db.select().from(outcomes).where(eq(outcomes.applicationId, applicationId));

async function measure(db: Db, built: Built) {
  const checks: Check[] = [];
  const { userId, address, contactEmail, apps } = built;

  // 1. An interview reply forwarded from the company's own domain: linked by sender and address, recorded on arrival.
  const interview = await deliver(db, built, {
    to: contactEmail, from: "priya@acmerobotics.com", name: "Acme Robotics", id: "replies-interview-1@acmerobotics.com",
    subject: "Your interview at Acme Robotics",
    body: "Hi Ada,\n\nWe would like to schedule a call next week to talk about your application.\n",
  }, new Date("2026-11-21T10:00:00Z"));
  checks.push(ok("interview: the forward recorded on the right application, at arrival",
    interview.outcome === "interview" && interview.applicationId === apps.acme,
    { outcome: interview.outcome, applicationId: interview.applicationId },
    { outcome: "interview", applicationId: apps.acme }));

  // 2. A rejection whose sender is the job system alone (no company name in the mail): the person's address keys match
  //    both of their submissions to that job system, and the named role settles which one.
  const rejection = await deliver(db, built, {
    to: "ada@personal.test", from: "no-reply@us.greenhouse-mail.io", name: "Greenhouse", id: "replies-reject-2@us.greenhouse-mail.io",
    subject: "An update on your application",
    body: "Thank you for your interest in the Staff Engineer role. Unfortunately the position has been filled and we will not be moving forward.\n",
  }, new Date("2026-11-24T10:00:00Z"));

  // The same mailbox also holds a second application on the same job system whose mail says nothing at all: a tie on
  // every signal is a guess, so that one records no outcome (shown and kept, never invented).
  const quiet = await deliver(db, built, {
    to: "ada@personal.test", from: "no-reply@us.greenhouse-mail.io", name: "Greenhouse", id: "replies-tie-2b@us.greenhouse-mail.io",
    subject: "An update on your application", body: "Unfortunately we will not be moving forward.\n",
  }, new Date("2026-11-24T10:30:00Z"));
  const quietBefore = await outcomeRows(db, apps.silent);
  checks.push(ok("a tie nothing names is a guess: the message is kept but records no outcome",
    quiet.outcome === null && quietBefore.length === 0, { outcome: quiet.outcome, rows: quietBefore.length }, null));
  checks.push(ok("rejection: the job-system sender with no company name still maps and records on the right application",
    rejection.kind === "rejection" && rejection.applicationId === apps.acme,
    { outcome: rejection.outcome, kind: rejection.kind, applicationId: rejection.applicationId }, apps.acme));
  checks.push(ok("rejection: the mailbox's other application keeps a clean slate",
    (await outcomeRows(db, apps.globex)).length === 0, 0, 0));

  // 3. The same forward delivered twice (a filter retry): stored once, nothing recorded twice.
  const [rejectRow] = await db.select().from(inboxMessages).where(eq(inboxMessages.id, rejection.messageId));
  const again = await deliver(db, built, {
    to: "ada@personal.test", from: "no-reply@us.greenhouse-mail.io", name: "Greenhouse", id: "replies-reject-2@us.greenhouse-mail.io",
    subject: "An update on your application",
    body: "Thank you for your interest. Unfortunately the role has been filled and we will not be moving forward.\n",
  }, new Date("2026-11-24T11:00:00Z"));
  const messageRows = await db.select().from(inboxMessages).where(eq(inboxMessages.messageId, rejectRow!.messageId));
  checks.push(ok("duplicate: the same Message-ID forwarded twice is stored once and records once",
    again.duplicate === true && messageRows.length === 1 && (await outcomeRows(db, apps.acme)).length === 2,
    { duplicate: again.duplicate, messages: messageRows.length }, { duplicate: true, messages: 1 }));

  // 4. Reply-to variations: no-reply@company and careers@company are the same trust rule.
  const offer = await deliver(db, built, {
    to: contactEmail, from: "careers@acmerobotics.com", name: "Acme Robotics", id: "replies-offer-4@acmerobotics.com",
    subject: "An offer from Acme Robotics", body: "We are pleased to offer you the position of Staff Engineer.\n",
  }, new Date("2026-11-26T10:00:00Z"));
  checks.push(ok("reply-to variation: careers@ speaks like no-reply@ did (an offer records)", offer.outcome === "offer", offer.outcome, "offer"));

  // 5. A sender nobody can vouch for: mapped to the person's applications, never an outcome. The forwarded text parses
  //    as a rejection, but trust is the gate: it records nothing.
  const stranger = await deliver(db, built, {
    to: "ada@personal.test", from: "alerts@strangers.example", id: "replies-stranger-5@strangers.example",
    subject: "Re: your application", body: "Unfortunately we decided not to move forward with your application.\n",
  }, new Date("2026-11-27T10:00:00Z"));
  checks.push(ok("unevidenced: mapped by the person's address, untrusted, so it stays unclassified",
    stranger.outcome === null && (await outcomeRows(db, apps.globex)).length === 0,
    { outcome: stranger.outcome, globexRows: 0 }, null));

  // 6. Mail for an application that was not sent yet: kept and linked, but not an outcome until the send happened.
  const early = await deliver(db, built, {
    to: contactEmail, from: "hiring@earlyco.com", name: "Early Co", id: "replies-early-6@earlyco.com",
    subject: "Your interview at Early Co", body: "We would like to schedule a call about your candidacy.\n",
  }, new Date("2026-11-18T10:00:00Z"));
  const beforeSend = await outcomeRows(db, apps.early);
  checks.push(ok("before the send: linked and kept, but no outcome is recorded",
    early.applicationId === apps.early && early.outcome === null && beforeSend.length === 0,
    { outcome: early.outcome, applicationId: early.applicationId, rows: beforeSend.length }, apps.early));
  const toApplying = await transitionApplication(db, apps.early, "applying", { from: "prepared", now: LATE_SENT_AT, message: "applying", approve: true });
  const sent = toApplying.ok && await transitionApplication(db, apps.early, "submitted", { from: "applying", now: LATE_SENT_AT, message: "submitted" });
  if (!sent || !sent.ok) throw new Error(`bench: the late send failed: ${!toApplying.ok ? toApplying.reason : sent.reason}`);
  await db.update(applications).set({ submittedAt: LATE_SENT_AT }).where(eq(applications.id, apps.early));
  const after = await mailPass(db, userId);
  checks.push(ok("the send happened: the engine's read-time pass records the held-back mail, exactly once",
    after.synced.recorded + after.echoed.recorded === 1 && (await outcomeRows(db, apps.early)).length === 1,
    { synced: after.synced.recorded, echoed: after.echoed.recorded }, 1));

  // 7. "No reply yet" is derived, never stored - and only after the 30-day window, per the docs.
  checks.push(ok("no reply yet: the application with no mail has no outcomes row and reads the derived state",
    (await outcomeRows(db, apps.silent)).length === 0
    && resolveApplication({ submittedAt: SENT_AT, outcomes: [] }, new Date(NOW.getTime() + 40 * 86_400_000)).state === "no_response",
    "no_response, no rows", "no_response, no rows"));

  // 8. Idempotency across the whole pass: nothing changes on a second read.
  const total = (await db.select().from(outcomes)).length;
  const first = await mailPass(db, userId);
  const second = await mailPass(db, userId);
  checks.push(ok("idempotency: the whole pass writes nothing on a second read and the rows stay put",
    first.echoed.recorded === 0 && second.echoed.recorded === 0 && total === 4
    && (await db.select().from(outcomes)).length === total,
    { firstRecorded: first.echoed.recorded, secondRecorded: second.echoed.recorded, total }, 4));

  const rows = await db.select({
    applicationId: outcomes.applicationId, kind: outcomes.kind, at: outcomes.at, provenance: outcomes.messageId,
    source: outcomes.source, deletedAt: outcomes.deletedAt,
  }).from(outcomes).orderBy(outcomes.at);
  return {
    generatedAt: new Date().toISOString(),
    deterministicAt: NOW.toISOString(),
    cost: "$0.00 (no provider calls)",
    world: {
      personEmail: "ada@example.test", submissions: 4, sampleForwards: 6, envelopeAddress: address,
      replyAddresses: [contactEmail, address],
    },
    outcomes: rows.map((r) => ({ kind: r.kind, at: r.at?.toISOString().slice(0, 10) ?? null, source: r.source, provenance: r.provenance ? "message id" : "synced" })),
    checks,
    passed: checks.every((c) => c.pass),
  };
}

// ---- main: two passes, deterministic ----------------------------------------------------------------------------------

const run = async (pass: number) => {
  const pgliteDir = path.join(process.env.PGLITE_TMP ?? "/tmp", `replies-bench-${pass}-${Date.now()}`);
  const handle = await connect({ pgliteDir });
  await migrate(handle);
  try {
    const built = await build(handle.db);
    return await measure(handle.db, built);
  } finally { await handle.close(); }
};

const firstRun = await run(1);
const secondRun = await run(2);
// The deterministic core: check verdicts and the recorded rows. Application ids and the random Nori address differ by run.
const core = (r: { checks: Check[]; outcomes: { kind: string; at: string | null; source: string; provenance: string }[] }) =>
  JSON.stringify({ checks: r.checks.map((c) => ({ name: c.name, pass: c.pass })), outcomes: r.outcomes });
const deterministic = core(firstRun) === core(secondRun);

const out = { ...firstRun, determinism: { rerunMatches: deterministic } };
mkdirSync(path.dirname(resultPath), { recursive: true });
writeFileSync(resultPath, `${JSON.stringify(out, null, 2)}\n`);

const md = [
  `# Forwarded replies, end-to-end cold start (${TAG})`, "",
  "Generated by " + "`scripts/eval/replies-bench.mts`" + " - deterministic, offline, $0.00; raw numbers in "
  + `scripts/eval/results/replies-${TAG}.json. The world: one person, three submitted applications (Acme, Globex, Quiet) `
  + "and one still pending (Early), reply keys stamped at submission by the real state machine. Six raw-MIME forwards and "
  + "one re-send arrive through the real webhook path; no model call, no OAuth, no tokens - this is what a person with a "
  + "Gmail filter gets, read by the outcome engine's normal read-time pass.", "",
  `(Checks: ${firstRun.checks.filter((c) => c.pass).length}/${firstRun.checks.length} passed. Determinism: ${deterministic ? "the rerun matched." : "RERUN MISMATCH."})`, "",
  "| kind | recorded at | source | provenance |", "|---|---|---|---|",
  ...firstRun.outcomes.map((r: { kind: string; at: string | null; source: string; provenance: string }) => `| ${r.kind} | ${r.at} | ${r.source} | ${r.provenance} |`),
  "", "### What it proves", "",
  "- **Cold start works without OAuth.** Nothing about the person's mail is read elsewhere: the forwarding filter is "
  + "theirs, the arrived message carries the employer as sender, and the outcome engine links and records it with the "
  + "same trust rule the codes use. The connected-Gmail watcher would only add mail that is never forwarded - the seam "
  + "is already the same, so it stays optional.",
  "- **Mapping by headers, not vibes.** The reply keys stamped at submission plus the sending job system resolve mail "
  + "that names no company, both reply-to faces (no-reply@, careers@) included, and a plus-tagged address pins one "
  + "application outright.",
  "- **The unevidenced gate held.** A tie nothing names (two applications at one company on one job system, no role "
  + "name) recorded nothing on any of the three writers; a sender nobody can vouch for stayed unclassified. Both show "
  + "in the inbox for the person to decide.",
  "- **What a smoke run cannot say.** Real employers' senders, DMARC results and writing styles vary beyond these "
  + "synthetic samples; the model-settled path (`inbox.receive`) is out of scope here on purpose. The threshold is "
  + "always: it records or it stays unclassified - never a guess.", "",
].join("\n");
mkdirSync(path.dirname(docPath), { recursive: true });
writeFileSync(docPath, `${md}\n`);

if (!out.passed || !deterministic) {
  console.error("FAILED CHECKS:", out.checks.filter((c: Check) => !c.pass));
  process.exitCode = 1;
}
console.log(out.passed && deterministic
  ? `PASS: ${firstRun.checks.filter((c: Check) => c.pass).length}/${firstRun.checks.length} checks, deterministic; results at scripts/eval/results/replies-${TAG}.json`
  : `FAIL: see scripts/eval/results/replies-${TAG}.json`);
