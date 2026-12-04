# Handover: the outcome engine and the mail path

How Norinote learns from what an employer does with an application. The full product docs are
[docs/outcomes.md](../outcomes.md) (the loop, segments, posteriors) and
[docs/inbox.md](../inbox.md) (the inbox itself); this file is the handover orientation — what
exists, how the pieces fit, and what to expect in the first week of real data.

## The layers (postures)

The engine has four operating layers, shipped across PRs #106, #107 and #112:

1. **Capture.** The event ledger `outcome_events` (migration 0022) records person actions and
   pipeline facts at the source: `maybe_applied`, `maybe_skipped`, `dismissed`, `submitted`, `sent`,
   `captcha_needs_you`, `cancelled`. Append-only in spirit: rows are written by the code that
   performed the action, after its write succeeded, and never updated or deleted.
2. **Mail-derived outcomes.** The `outcomes` table (one active row per application and kind —
   reply / interview / rejection / offer; `source: inbox/manual`; removal is soft so mail never
   re-adds a removed kind). "No response" (30 days of silence) is derived on read, never stored.
3. **Measurement.** `GET /api/outcomes/conversion` groups submitted applications into conversion
   segments (by job system, role family, what the render loop did to the resume) with the same
   settled-denominator rules the summary uses: counts under 5 are reported but never actioned.
4. **Acting on it.** Two consumers: the beta-binomial posteriors (`packages/match/src/posterior.ts` —
   κ = 4 pseudo-applications against a published cold-start prior of 0.0635, `gate: measured` only
   when the 90% credible interval is ≤ 0.10 wide, pooled priors only from ≥ 5 settled pool
   applications), and the shortlist outcome nudge (`packages/match/src/outcome-learning.ts` — after
   10 resolved applications, at most 0.05 total age-decayed movement, with a reason line on the row).
   "Cold-start numbers are never presented as measurements" is the standing rule; downstream
   consumers act on measured buckets only.

Ledger semantics worth keeping: autopilot is never the person (the strong-fit autopilot records no
`maybe_applied`); mail-derived signals are not ledger rows (they live in `outcomes`, one writer each);
`GET /api/outcomes/events` is the merged read; the ledger never branches the pipeline — an event
describes, it does not decide. The read-only report is `npx tsx scripts/outcomes-report.mts`.

## The MailSource seam

Every mail-derived signal reaches `outcomes` through one function: `syncMailSignals(db, userId,
source)` in `packages/match/src/mail-source.ts` — the rules (one active kind, submitted applications
only, first of a kind wins, a removed kind stays removed) live with the writer so every provider
inherits them. The provider is a `MailSource` interface with three implementations:

- `ownedInboxMailSource` (`mail-source-inbox.ts`) — the live provider: employer replies arriving at
  the person's own Norinote inbox by forwarding (below). Wired into every outcomes read.
- `noMailSource` — yields nothing; the unconnected state and the tests default.
- `fixtureMailSource` — replays recorded signals through the same writer for tests and benchmarks.

The Gmail OAuth watcher (Composio) stays reserved as the future provider; making it live is one call
site on the same seam. Nothing else may write to `outcomes` from mail.

## The forwarding flow (owned inbox, no OAuth)

The privacy decision: no Gmail tokens. Instead, the person points a one-time filter in **their own
mail client** at the ATS plus company sender domains of their submitted applications and forwards to
their `@in.norinote.xyz` address. The forwarded message arrives through the existing provider webhook
(`/api/inbox/webhook/:provider`) with the employer still the sender, and everything downstream is
reused, not duplicated:

1. **Reply keys are stamped at submission.** `applications.reply_addresses` (migration 0024) is
   written by `transitionApplication` when the send is marked: the contact email exactly as submitted
   (a plus-tag like `user+gh7@` can pin one application), the account email, and the person's Nori
   address.
2. **Recipient headers are kept at receive.** `inbox_messages.meta.recipients` (envelope first, then
   To/Cc/Delivered-To; addresses only, ≤ 10) is stored with each message.
3. **Linking.** A recipient header naming an application's reply keys weighs 3 — it says "the
   person's mailbox", never which company — so direct employer evidence (weight 4/5) always outranks
   it, and ties prefer the key-matched candidate.
4. **Ambiguous links record nothing.** When the linker flags a tie (`meta.link.ambiguous`), the
   arrival, the read-time sync, and the provider all refuse to record. Mail from a stranger that
   parses as a rejection is kept, shown, and unclassified; the person can always add an outcome by
   hand from the inbox ("never record an outcome that isn't evidenced").
5. **The person-facing card.** "Connect my replies" on the Inbox page shows the two Gmail filter
   steps and a clipboard-ready `from:(…)` filter string built from `replyDomains` (additive field on
   `GET /api/inbox/address`: the submitted applications' company/apply-host domains plus their ATS
   mail domains). Verified rendered in the live dashboard.
6. **Retention.** A 6-hourly sweep deletes mail older than `INBOX_RETENTION_DAYS` (default 90); the
   classification is rules-first with the small model only when unsure.

The offline benchmark `scripts/eval/replies-bench.mts` (writeup
[docs/eval/replies-run1.md](../eval/replies-run1.md)) proves the cold-start path through real MIME
parsing on synthetic forwards: 11/11 checks, duplicates store once, mail arriving before the send is
held back and records when the send happens, the tie and the untrusted sender record nothing.

## What the first week of real data should look like (and what is normal)

- **Mostly confirmations, few replies, and that is fine.** Volume is small at start; expect the early
  submissions of the flywheel (a strong-fit job goes from seen to prepared in under a second per
  NORI-12) to produce confirmations and a handful of outcomes, not a studio-sized sample.
- **"No reply yet" appears nowhere in storage** — 30 days after submission an application with no
  outcome is *derived* as no-response, so in week one almost everything is "pending", not "silent".
- **Segments stay non-actionable until counts pass 5**: `smallSample` flags are expected and are the
  design working; posteriors stay `gate: "prior"`/`"provisional"` until a person's settled
  applications accumulate (their own observations hold the posterior majority from k = 5 on).
- **The nudge stays quiet** — it needs 10 resolved applications before it moves fit by anything at
  all. If it fires in week one, look for a counting bug.
- **Forwarding coverage is the input to watch.** If a week passes with real submissions and zero
  inbox traffic, check the person actually enabled the mail filter; the "Connect my replies" card's
  domains come from submitted applications' reply keys, so coverage follows submissions.
- **The event ledger should show the person's path**: `submitted`/`sent` rows appear per application
  (with `captcha_needs_you` where a real wall was hit — those are not failures of the engine, they
  are the engine declining to act for the person). A week with ledger rows but no `outcomes` rows is
  expected; the reverse (outcomes with no send) is a bug.
- Read it with `npx tsx scripts/outcomes-report.mts --since <date>` (aggregate rates by fit band,
  system, family; needs `npm run db:migrate` first on an older database) and
  `GET /api/outcomes/conversion?days=7` for per-person segments.
