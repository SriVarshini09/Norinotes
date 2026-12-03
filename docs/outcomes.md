# Outcomes loop

What happened to each application, recorded honestly, and used carefully: per-user stats, a small per-user nudge to
matching, a measurable view of tailoring, and a product-level report. Code: `packages/match/src/outcomes.ts` (recording,
history, summary), `packages/match/src/outcome-learning.ts` (the nudge), `apps/api/src/routes/outcomes.ts`,
`scripts/outcomes-report.mts`. Migration `0006_outcomes_loop`.

## Recording

| What happened | Where it comes from | Stored as |
|---|---|---|
| recruiter reply, interview/scheduling, rejection, offer | a classified inbox message linked to a submitted application, not spam, from the company or its job system (`meta.trusted`) | `outcomes` row: application_id, kind (`reply`, `interview`, `rejection`, `offer`), at = arrival time, source `inbox`, message_id |
| the same, arriving at the user's own mailbox | read from their connected Gmail (employer replies, docs/inbox.md), stored as a snippet and recorded the same way; or the user: `POST /api/applications/:id/outcomes` | `outcomes` row, source `inbox` (with message_id) or `manual` |
| confirmation of receipt | a linked, trusted `confirmation` message | `applications.confirmed_at` and `receipt.confirmation` (not an outcome) |
| no response | 30 days after submission with no active outcome | derived on read, never stored |

- **One per application and kind.** A unique index (`outcomes_application_kind_active_uq`, active rows only) keeps at
  most one active outcome of each kind per application, and every writer inserts with on-conflict-do-nothing. The first
  message of a kind records it (`at` is its arrival); a later message of the same kind adds nothing. The inbox package
  writes the row, with its message id, as the mail arrives; `syncInboxOutcomes` records anything the inbox missed (at most
  one row per message, unique `message_id`) and gives older rows without a message id theirs. A message the model later
  settles as another kind moves its row, unless the application already has that kind, in which case the row is dropped;
  one settled as not an outcome drops it. Unlinked, spam and untrusted messages, and applications never submitted, are
  ignored. Trusted is one rule for codes and outcomes (`speaksForApplication` in packages/inbox): the company's own
  domain, an ATS display name naming it, or the job's own job system.
- **When it runs.** On every read that needs it (`GET /api/applications/:id/outcomes`, `GET /api/outcomes/summary`) and
  before the nudge is recomputed. It is a few indexed queries, so no daily job is needed and the worker is unchanged.
- **Corrections.** `DELETE /api/applications/:id/outcomes/:outcomeId` (or `?kind=rejection` for every active row of a kind)
  sets `deleted_at`; the row stays, and a kind the person removed is never recorded again from mail (neither the same
  message nor a later one of that kind). Then add the right one with POST.
- **Manual add.** `{ kind, at? }` (ISO time, default now, not in the future). An active outcome of the same kind is returned
  (200) instead of a second one; a new one answers 201. The application must be submitted (409 otherwise). Every route
  checks ownership: another user's application is a 404.

## Summary: `GET /api/outcomes/summary`

For the signed-in user only. `overall`, then `bySystem`, `byRoleFamily` (from the title, the same classifier matching uses),
`byFitBand` and `byResume`; each group has:

`applications` (submitted), `settled` (an outcome or 30 days of silence), `pending`, `responses` (any outcome; a rejection
is a response), `interviews` (interview or offer), `rejections`, `offers`, `noResponse`, `responseRate`, `interviewRate`,
`rejectionRate` (over settled applications, so recent ones do not drag rates down), `medianDaysToFirstReply`, `smallSample`.

- **Small samples.** Under 5 settled applications a group shows counts only: every rate is `null` and `smallSample` is true.
  The median needs 5 replies. `minSample` and `noResponseDays` are in the response.
- **Fit bands.** `0.8+`, `0.6-0.8`, `widened` (rows the widening ladder added), plus `under 0.6` and `unranked` (never on the
  shortlist, e.g. a pasted job URL). The band uses the raw fit: an outcome nudge is subtracted again, read from its reason.
- **Resume.** `off` (no tailoring report), `v1` (tailoring report version 1 with model rewrites), `v1-selection` (selection
  only; the model was unavailable). Recorded once per submitted application in `applications.tailoring_version`, so later
  edits to a resume do not rewrite history. No automatic tailoring change is made from this yet.
- **Dashboard.** The Tracker page shows the overall counts and rates, then role family and fit band, with counts only for small samples.
- `learning`: whether the nudge is active, how many resolved applications it has (`needed`: 10) and its current nudges.

## Learning: the outcome nudge

A per-user adjustment that is small, explainable and conservative.

- **Minimum sample.** Only after 10 resolved applications (an outcome, or 30 days of silence) submitted within the last year.
- **Signal.** Positive: a reply, interview or offer. Against: a rejection (weight 1) or silence (weight 0.5). Every
  application is weighted by age (half-life 90 days); older than 365 days is ignored.
- **Dimensions.** Role family and seniority (the spec's, else from the title), job system, and board size (open postings on
  the company's board at its last poll: small under 25, mid-size under 200, large; the only company size signal we have).
- **Per value** with at least 3 resolved applications: a smoothed positive rate (2 pseudo-applications at the user's own
  overall rate) minus the overall rate, times 0.1, capped at +/-0.02. Values within 0.005 of zero are dropped. With no
  positive (or no negative) signal at all there is no contrast and no nudge.
- **Per job** the matching values add up, capped at +/-0.05, rounded to 0.01.
- **Where it applies.** In `scoreCandidates` (shortlist.ts), after the gates and the lane minimum have seen the raw fit, so a
  nudge never admits a job those turned away and never overrides a gate. It moves the stored fit (and the ranking key) and
  adds a reason in second place, e.g. "From your replies: 5 of 6 data analysis applications led to a reply or interview,
  against 5 of 12 overall (+0.02 fit)". The reason carries the exact change, so the raw fit can always be recovered.
  A later rebuild that re-checks older rows against the lane minimum uses that raw fit too, so a nudge never removes a row.
- **Storage.** `profiles.preferences.outcomeLearning` (version, computedAt, resolved, positive, active, nudges), written with
  `jsonb_set` so other preferences are untouched. Recomputed when older than 6 hours at the next shortlist build, and at
  once after a manual change or a summary read. A new nudge shows from the next shortlist rebuild. A failure in the
  nudge never fails a shortlist: the rows stay as scored.

## Product report

`npx tsx scripts/outcomes-report.mts [--since YYYY-MM-DD] [--json]` prints aggregate rates for all users by fit band, job
system, role family and resume version (same rules: settled denominator, counts only under 5). It is read-only: it does
not migrate or sync, so run `npm run db:migrate` first on an older database. `DATABASE_URL` selects Postgres, else the local
PGlite.

## The event ledger (flywheel Layer 3)

`outcome_events` (migration 0022) is the append-only ledger of person-visible signals the mail loop never sees. Code:
`packages/match/src/outcome-events.ts` (kinds, deciding, recording, the merged read), capture hooked at the source:
`transitionApplication` and `createApplication` (packages/apply/src/store.ts) and `dismissShortlistJob`
(apps/api/src/routes/shortlist.ts). Endpoints: `GET /api/outcomes/events` (the merged ledger) and
`GET /api/outcomes/conversion` (the conversion segments below).

| Kind | Source | What it records | Where it comes from |
|---|---|---|---|
| `maybe_applied` | person | An Apply on a maybe-queue row, with the application it created | `createApplication` (`by: "person"`) |
| `maybe_skipped` | person | A Skip on a maybe-queue row | `dismissShortlistJob` |
| `dismissed` | person | The person's dismissal of a shortlist row that was on Today | `dismissShortlistJob` |
| `submitted` | pipeline | The state machine reached `submitted` (data: from, by, and `markedSent` on the person's word) | `transitionApplication` |
| `sent` | pipeline | The send is trusted to have reached the employer: the submit step read the employer's own confirmation, or the person's marked-as-sent word | `transitionApplication` |
| `captcha_needs_you` | pipeline | The form parked for the person at a captcha or an account wall (data: `captchaHeld`) | `transitionApplication` |
| `cancelled` | pipeline | "Cancelled by you", a single cancel or a batch Stop | `transitionApplication` |

- **Append-only, at the source.** Rows are written by the code performing the action, after its write succeeded: an
  event never describes something that did not happen. Ledger rows are never updated or deleted - the shortlist and
  application rows can be rewritten by later runs; the ledger remembers what the person did. The only failure mode is a
  missing migration, which the gate catches; nothing in the pipeline branches on the ledger.
- **Mail-derived signals are not ledger rows.** They keep living in `outcomes`, which owns one-active-outcome-per-kind,
  corrections and removals. The merged read (`listOutcomeLedger`, the `/events` endpoint) shows both tables as one
  timeline, mail rows under `"mail"`.
- **"No reply yet" is never a stored event**, here or in `outcomes`: a submitted application with no outcome is derived
  as "no response" 30 days after submission, on read, in both the summary and the conversion segments.
- **Autopilot is not the person.** The strong-fit autopilot creates applications with `by: "system"` and records no
  person action; a "Apply for me" batch is the person's approval and records theirs.

## Mail sources (`MailSource`)

Where mail-derived outcome signals would come from once a provider exists
(`packages/match/src/mail-source.ts`). `syncMailSignals(db, userId, source)` records a provider's signals into
`outcomes` with the same rules as every other writer (one active outcome per application and kind, submitted
applications only, first of a kind wins). Two providers stand today:

- `noMailSource`: the production seam - nothing extra is recorded beyond the owned inbox's own path.
- `fixtureMailSource`: replays recorded signals, for tests and the smoke benchmark, through the exact function the real
  provider will call.

The real provider is the connected-Gmail employer-replies watcher (blocked on the person's Google OAuth client). When it
lands it adapts to `MailSource` and the wiring is one call site.

## Conversion segments: `GET /api/outcomes/conversion`

`packages/match/src/segments.ts` groups the submitted applications of the signed-in user by where they went and what the
render loop did, with the same stats the summary uses (settled denominator, counts only under 5):

- `bySource`: the boarding source - the job system the posting was read from (`jobs.ats_type`).
- `byRoleFamily`: the title classifier matching uses (the same `roleFamilyOf`).
- `byEmphasis`: what the fit-tuned render loop did with the resume the employer read (`kept` - the loop's second look
  scored higher and the added lines stayed; `measured` - it ran and kept nothing; `off` - no loop). Read from the
  application's own resume's tailoring report (`resumes.atsChecks.tailoring.renderLoop`), never from the live loop.

`days` cuts the cohort by submission time: 7, 30, 90 or 365, or `0` for all time; the default is 90. Every group
carries sample-size counts (`applications`, `settled`, `pending`), the rates over settled
applications, and `smallSample`.

## Posteriors

The segments' `posterior` field (packages/match/src/posterior.ts) turns a bucket's settled-application counts into a
beta-binomial estimate that can be acted on without pretending small numbers are measurements. All of it is closed-form
math, no model calls, unit-tested against hand-computed cases.

**The exact shrinkage formula.** For a bucket with `k` settled applications (an outcome or 30 days of silence) and `i`
interviews or offers among them, a prior rate `p0` and prior strength `κ = 4` pseudo-applications:

```
posterior = Beta(κ·p0 + i,  κ·(1 - p0) + k - i)
mean      = (κ·p0 + i) / (κ + k)
interval  = the 90% credible interval (5th and 95th percentiles of the posterior)
```

**When each term applies.**

- `k = 0`: the posterior *is* the prior, `gate: "prior"`. The person's number is a base rate, and the response says so.
  Cold-start numbers are never presented as measurements, here or anywhere else.
- `k >= 1`: the person's own settled applications are the likelihood, one observation each, and the estimate shown is
  always their own posterior. Pooled and published rates only ever move the prior `p0`; they are never mixed into the
  person's likelihood and never override their posterior. At `κ = 4` the person's own observations hold the majority of
  the posterior weight from `k = 5` on - the same threshold at which a pooled prior becomes available at all - and below
  that the row is `gate: "provisional"`.
- The prior itself: the pooled cross-user rate for the same bucket, but only when the pool has seen at least 5 settled
  applications (`k_pool >= 5`, PRE-70's gate). A pooled prior is itself a shrunken mean - the same formula applied to
  the pool's counts against cold start - so one heavy-tailed user cannot drag it. Below 5, prior = cold start.
- **Confidence gate**: `gate: "measured"` when the person has `k >= 1` and the 90% interval is at most 0.10 wide
  (±0.05 around the mean). Anything else is provisional and counts only. Downstream consumers of these estimates act on
  measured buckets only.

**The cold-start prior is published, cited data.** The published base rates for this kind of funnel:

- 4.7% - the average applicant's callback rate, Kroft, Lange & Notowidigdo, "Long-Term Unemployment and the Great
  Recession", Quarterly Journal of Economics 2013 (12,054 fictitious resumes; the study's base callback rate). Data
  page: [korykroft.com/files/Kroft_Lange_Noto_Resume_Study.pdf](https://www.korykroft.com/files/Kroft_Lange_Noto_Resume_Study.pdf).
- 8.0% - the interview rate per application of Huntr tracker users who sent 11-20 applications in Q3 2026, the best
  band in the report (2.4% for 100+ applications; 84,753 logged applications). Volume makes it worse, which is exactly
  the flywheel's thesis. Source: Huntr, "Q3 2026 Job Search Trends Report",
  [huntr.co/research/job-search-trends-q3-2026](https://huntr.co/research/job-search-trends-q3-2026#number-of-applications)
  (self-reported tracker data; fetched 2026-12-03).

`p0 = (0.047 + 0.08) / 2 = 0.0635`. The band's width is deliberately kept out of the posterior: the two studies measure
different things at different scales, so the midpoint is the prior and κ stays small enough that a handful of the
person's own outcomes dominates it.

## Not done yet

- No automatic change to tailoring from outcomes; the summary only makes it measurable.
- Outcome kinds are the inbox's; a "withdrawn by me" or "position closed" outcome would be a new kind.
- Without a connected Gmail, replies that reach only the user's own mailbox are added by hand. With one, the employer
  replies watcher reads them (rules only; a mail the rules find ambiguous keeps the rules' reading).
- The ledger has no retention policy; it is small (one row per person action and per machine transition) and holds no
  personal data beyond job titles and companies.
