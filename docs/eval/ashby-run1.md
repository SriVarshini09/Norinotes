# Ashby dry-fill eval, run 1 (1 Dec 2026)

Code: packages/apply (flow, fill, form, dom, drivers/ashby, drivers/career-site, careers), packages/answers (slots).
Scripts: `scripts/eval/ashby-targets.mts` (fresh postings), `scripts/eval/ashby-live.mts` (dry fill). Raw results are
not committed (they carry the postings list); regenerate them with the two commands below.
Applicant: the same fictional "Test Applicant" every apply eval uses (`scripts/eval/lib/applicant.ts`). No model key
(`AI_DAILY_TOKEN_BUDGET=0`), so this is the worst case for long questions and costs no model spend. Nothing is submitted:
`ALLOW_REAL_SUBMIT` is deleted, `dryRun` is true, and the driver refuses to click.

## Sample

36 fresh public US Ashby postings, published in the last 7 days, at most 2 per company, drawn with `--shuffle` from the
197 Ashby boards in `BOARD_REGISTRY` and the open-ats-feed list (30 companies across the sample). Targets are read
through the public posting API (`api.ashbyhq.com/posting-api/job-board/{token}`, robots.txt obeyed, 1.5 s between
boards); `jobs.ashbyhq.com/api/` is never called. Each form is read from the page in a warm browser context.

```
npx tsx scripts/eval/ashby-targets.mts 36 ashby-targets.json --shuffle
npx tsx scripts/eval/ashby-live.mts --targets ashby-targets.json --json after.json --html out/
```

## What is measured

Per form: the required fields the driver discovered, how many it filled, and for each required field left empty the
cause. "Asked of the person" is a question only the person can answer (factual, legal, consent, custom) that was raised
as a pending question with a readable label. A miss is anything else: a label not read, a profile answer that exists and
was not filled, or a field neither filled nor asked.

Wrong fills are filled required fields whose value is not what the field asks for: a contact detail in a question that
only mentions it, a URL in "how did you hear about us", prose in a date picker, a menu value that is not one of its
options, an upload that is not the resume in the resume field.

Discovery also compares the form's own question entries (`[data-field-path]`) against the discovered fields: an entry no
discovered field covers is a question the person answers after the click, or never sees.

## Before and after, same 36 postings

| metric | before | after |
|---|---|---|
| required fields found | 301 | 309 |
| required fields filled | 218 (72.4%) | 218 (70.6%) |
| asked of the person (correctly routed) | 81 | 91 |
| handled: filled or correctly asked | 99.3% | 100% |
| forms with no miss and no wrong fill | 32 of 36 | 36 of 36 |
| wrong fills | 1 | 0 |
| question entries never discovered | 67 | 0 |
| runs that failed outright | 1 | 0 |

The filled count is the same in both runs, and the percentage is lower after because 8 more required questions are now
found: the self-identification block (gender, race, veteran status) sits outside the form container and used to be
invisible. Every one of them is asked of the person, not guessed. Fields filled per form ran from 4 to 10; 6 forms had
every required field answered and stopped ready to submit ("filled").

## Failures found, and what changed

Each was reproduced on the posting named, and the fix is in the diff:

| what happened | where | fix |
|---|---|---|
| "First name" filled with "Test Applicant": Ashby keys both name boxes `_systemfield_name` | alan/44a38da4 | the label decides first/last before the stable key does (`classifySlot`) |
| "+1 415 555 0134" typed into "…a community you consider top 1%… what makes it excellent?": the phone rule matched "ex**cell**ent" | ashby/43417a55 | whole-word phone rule; a long answer never takes a profile value |
| the LinkedIn URL pasted into "How did you hear about Hex? (eg LinkedIn, Friend…)" | hex/0b305b41 | hear-about questions are the person's, not a link |
| "San Francisco" became "Francisco Morazán, Honduras" | n8n/277cb745 | a suggestion is taken only when it matches; the typed text stands otherwise |
| "San Francisco" became "California, United States" | gen-digital/1ec11721 | the fallback no longer arrow-keys into the first suggestion |
| a date picker took "Two weeks after an offer" | openai/eb3b695e, openai/d22b6934, mercor/dbf687c6 | date pickers are their own widget; an answer that is not a date becomes a question |
| 67 question entries never seen: gender, race, veteran status, and each board's own demographic questions | 14 forms | the form root widens to cover Ashby's survey section; `_systemfield_eeoc_*` keys map to the EEO slots |
| an Ashby posting kept on a company's own site was parked as "not supported" | driver selection | the job's stored ATS picks the driver, which walks the company page's Apply step (like the Greenhouse path) |
| a bot check rendered in place of the form failed the run | none in this sample | parks as `needs_user` captcha (new e2e: bot-check.e2e.test.ts) |
| a form that mounts a beat after the page loads (no `<form>`, CSP refuses `waitForFunction`) failed as "No application form fields found" | parallel/8b4ff118 | bounded poll for evidence of a form, then discover again |

Every fill the driver reported was one it had set and read back on the page; a value that did not read back is reported
as unresolved and becomes the person's question, and neither run had one.

## Still left to the person

See "Known limits (Ashby)" in docs/applying.md: a required upload that is not the resume, long answers without a model
key, a start date stated as a sentence, "how did you hear about us", a yes/no question that only mentions the person's
city, and every bot check.

## Cost

No model calls (no key): $0. 72 page loads of 36 postings, twice, plus the target listing.
