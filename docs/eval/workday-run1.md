# Workday dry-fill eval, run 1 (1 Dec 2026)

Code: `packages/apply/src/drivers/workday.ts` (the wizard walk), `packages/apply/src/fill.ts` (Workday's dropdown and
search-prompt widgets, the address classes), `packages/answers` (slots and the plan). Scripts:
`scripts/eval/workday-targets.mts` (pick fresh postings), `scripts/eval/workday-live.mts` (dry-fill them). Raw results:
`scripts/eval/results/workday-live-run1.json` (the last of four passes; each pass re-ran all 18 postings after a fix). Applicant: the
fictional "Test Applicant", test.applicant@norinote.test, Oakland CA, US work authorisation without sponsorship, no EEO
choices, no attestations.

Nothing was submitted: `ALLOW_REAL_SUBMIT` is deleted at the top of the script, `dryRun` is true, and
`recordSubmitClick` throws, so a submit click would fail the run loudly.

## What was run

18 postings posted in the last 7 days at 18 US Workday tenants, two per company where a company had two fresh ones, from
the seeded tenant list (`kalil0321/ats-scrapers`, MIT). Every tenant is reached over its public site: the list API is read
inside the same browser the eval fills in, because Workday's CXS API answers 429 to a bare server fetch from this machine
(the ingest connector reads it from production, and that path is unchanged).

Each posting: prepare (`prepareForm`), then the driver's `fill` with the fictional applicant, then the tenant's public
questionnaire is read through the same browser and every required question is classified the way the planner classifies
it.

## Numbers

| measure | result |
|---|---|
| postings | 18 |
| reached the application flow | 18 (100%) |
| parked as one step left at the tenant's sign-in (kind `account`) | 12 (67%) |
| reached a fillable wizard page without an account | 6 (33%) |
| dead ends (no form found, run failed) | 0 |
| field errors, validation errors, captchas | 0 |
| wizard steps seen (progress bar) | 5, 6 or 7 per tenant |
| required tenant questions | 213 |
| of those answered from the profile | 60 (28%) |
| of those for the person (legal, EEO, their own facts) | 153 (72%) |
| average fill time per posting | 15.6 s |

Every posting is handled in the sense that matters for Workday: an application Nori can take to the end, either filling
the wizard now or waiting for the person to sign in and then filling it. None of the 18 ends with "not supported".

The 6 that do not wall on the first page are tenants whose wizard opens at My Information without an account (2020
Companies, ABC Supply, AB InBev). The driver fills their first page (1 to 7 fields, depending on how many required
questions the tenant asks there) and stops on the tenant's own questions, which is the designed behaviour: a required
question nobody can answer is asked, never guessed.

The 28% is a floor, not a ceiling: the plan is built before the click, and for Workday the form cannot be read ahead of
the click (`Driver.readable`), so nothing but the profile can answer at fill time. Reading the tenant's questionnaire
from its public API at prepare time — the same endpoint the eval reads here — would let the answer bank and one small
model call cover more of those 153 before the person is ever asked. That is the next piece of work, not part of this PR.

## Top failures found and fixed during the run

Four live failures drove code in this PR, each fixed and re-measured:

1. **Every page took 30 s** (`pageErrors` waited out Playwright's default 30 s timeout on a locator for an error banner
   that was not on the page). A page now takes 1 to 3 s; the whole 18-posting run takes 5 to 6 minutes including prepare.
2. **Fields from a page the wizard had left were re-filled** (a hidden file input from My Experience was discovered on
   Application Questions and uploaded again, and the revealed-field rounds kept re-reading it). Discovery now keeps a
   field only when it is showing, or its own field block is.
3. **"Phone Number" failed validation on three tenants** (2020 Companies twice, AB InBev twice). Their phone widget keeps
   the dialing code in its own field and empties a value that arrives with the code in it. A phone field that reads back
   invalid is now typed as digits without the country code.
4. **"State" did not read back on ABC Supply** once its menu picked "Wisconsin": the button shows "WI". A dropdown's
   read-back now accepts the button's label or a changed value as well as its text.

Earlier in the same eval, two tenants also failed with "Country: the list did not open" on a menu Workday had already
prefilled (its country comes from the browser's locale). A menu whose shown value already means the wanted answer is now
read and left alone instead of opened.

## What is still open

- Tenant questions that need more than the profile (the 153 above): answered by the person today, or by the answer bank
  and one small model call once the questionnaire is read at prepare time.
- Workday's My Experience section beyond the resume upload: work-history and education entries are lists with their own
  Add buttons. The driver leaves them to the person rather than inventing entries; Postings that require a first entry
  (a few do) will park with that as a pending question.
