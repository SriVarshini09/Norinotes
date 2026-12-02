# Careers-site dry-fill eval, run 1 (1 Dec 2026)

Code: `packages/apply/src/drivers/careers-site.ts` (the walk and the company's own form), `packages/apply/src/fill.ts`
(the dialing-code menu fix, below), `packages/ingest/src/connectors/careers-site.ts` (the reader PR's connector, run as
the collection stage). Scripts: `scripts/eval/careers-site-targets.mts` (curate companies into a local PGlite through
`ensureCareersSiteCompany`), `scripts/eval/careers-site-live.mts` (collect with the connector, then dry-fill). Raw
results: `scripts/eval/results/careers-site-run1.json` (the last full pass; three passes were run, each re-running every
site after a fix). Applicant: the fictional "Test Applicant", test.applicant@norinote.test, San Francisco CA, US work
authorisation without sponsorship, no EEO choices, no attestations.

Nothing was submitted: `ALLOW_REAL_SUBMIT` is deleted at the top of the script, `dryRun` is true, and
`recordSubmitClick` throws, so a submit click would fail the run loudly. Spend stayed at $0.00: no model key is read
(`OPENAI_API_KEY` deleted) and `AI_DAILY_TOKEN_BUDGET=0`, so every answer came from the profile slots and the rule-based
fallbacks.

## What was run

150 companies whose hiring runs on their own careers site (no ATS), curated by hand from public company lists (the
hiring-without-whiteboards index among them) with every URL verified once against its public page; each went into the
local PGlite as a `careers-site` company through the same registry helper discovery uses. The live connector then read
every site (polite layer, robots.txt and Crawl-delay obeyed, one site at a time), kept postings posted in the last 7
days with a US location, at most 3 per company, and each picked posting was prepared (`prepareForm` reads the posting
page ahead of the click) and dry-filled by the careers-site driver.

The pool is honest about what exists: venture-tech companies that look like they hire on their own site almost always
run an ATS behind their own domain (Ashby, Greenhouse), and most own-site pages carry no JobPosting JSON-LD, so the
connector reads them and finds nothing. That is most of the 120 empty sites.

## Numbers

| measure | result |
|---|---|
| sites curated and read | 150 |
| sites the read failed on (403, robots.txt unreadable) | 7 |
| sites with no postings the connector could read | 120 |
| sites with fresh US postings | 6 (Ochsner Health, Cleveland Clinic, Johns Hopkins Medicine, OneMain Financial, Pleo, Sixt) |
| postings found | 126 |
| postings posted in the last 7 days, US | 14 |
| dry-filled | 14 |
| filled needing nothing from the person | 6 (OneMain ×3, Sixt ×3) |
| needs_user: Cloudflare captcha at the walk | 4 (Cleveland Clinic ×3, Ochsner ×1) |
| needs_user: robots.txt refuses the application page | 3 (Johns Hopkins Medicine) |
| needs_user: required questions for the person | 1 (Pleo) |
| failed | 0 |
| fields filled | 49 (34 from the profile, 15 from the plan) |
| resumes uploaded | 10 |
| required questions left for the person | 5 |
| average fill time | 8.5 s (median 6.8 s; the fills that reached a form took 0.4–31 s) |

The 15–20 target was not reached: the pool's real 7-day US yield is 14 postings. Widening the window or counting
stale postings would have been dishonest; instead the curation went three rounds deeper (the last pass added Ochsner,
Methodist Healthcare System and McLaren from a dedicated health-system probe) and stopped where the public pages ran
out.

## What the runs found and what changed

- **Dialing-code menus** (pass 2): OneMain's application has a "Country Code:" select whose options are `+1`, `+44`,
  `+1242`… The filler resolved it with the country's name ("United States") and never matched. Fixed in
  `fill.ts`/`form.ts`: a country menu whose options are all dialing codes is answered with the profile phone's own
  dialing code (`phoneDialCode`). OneMain went from 1 pending question to filled needing nothing.
- **"Your full official name"** (pass 3, Pleo): the label classified as `custom` and the person was asked a name the
  profile has. `classifyField` now reads "official name" like "legal name" and "full name". Pleo's fill went from 7
  fields to 8, pending 5 → 4.
- **Delegated systems lose the plan's drafts** (Pleo, not fixed here): a careers-site posting whose Apply walk reaches
  a known system (Lever, Ashby, Workday, Greenhouse) is handed to that system's driver, but the answer plan was built
  from the careers page, not from the form the walk lands on. Profile slots still answer the standard questions; the
  long free-text questions (story, motivation) go to the person, because at the click only their own data may answer.
  The clean fix — re-reading the schema on the form the walk reaches and planning from it — is a follow-up; it needs a
  prepare-time walk, not a fix in the filler.
- **Bot checks are the wall, not the form**: Cleveland Clinic (WordPress careers site, JSON-LD on its homepage's three
  featured jobs) and Ochsner open behind a Cloudflare check, and Johns Hopkins's robots.txt refuses the application
  pages. These park exactly as designed: a captcha for the person, or a robots refusal.

## What the numbers mean

The pipeline works end to end on the sites that qualify — collect, read the form before the click, fill from the
profile and the plan, upload the resume, and ask the person only what is theirs — and every one of the 14 ended in a
designed state, none failed. The binding constraint is supply: of 150 real companies hiring on their own sites, 6 had
a US posting inside the 7-day window the connector could read, and 4 of the 6 put a bot check or a robots refusal in
front of the form. Careers-site postings are also older on average than ATS boards' (OneMain's and Pleo's posting
dates are days to weeks old), so the freshness window bites harder here than on Greenhouse or Lever.
