# Workable live dry-fill, run 1

2026-12-01, 20 fresh US postings (posted in the last 7 days) picked from the seeded Workable boards
through the public widget API, prepared and dry-filled with the fictional applicant (`scripts/eval/lib/applicant.mts`,
noModel: every answer the plan would draft or the answer bank would supply stays pending, so the fill numbers are the
floor). The run stops before submit; nothing was sent.

| metric | value |
| --- | --- |
| Postings that reached the form | 20/20 |
| Postings fully handled | 20/20 |
| Required fields on the forms | 293 |
| Required fields filled | 148 (51%) |
| Required fields left to the person | 145 |
| Wrong fills | 0 |

Fully handled = the form was read and filled, and every required field either has a value or is a factual/attestation
question that only the person may answer (age, criminal history, availability, story questions under noModel, EEO). The
left-to-the-person set is dominated by noModel pends; with the model and the person's answer bank these are the questions
the plan asks about, and the factual ones (age, convictions, weekends/evenings availability) stay the person's under any
model. One noModel floor caveat: the 360Dialog board's `[Do not use AI for this]` questions were parked by the AI-trap
rule, as designed.

| company | role | result | required filled | to the person | wrong fills | time |
| --- | --- | --- | --- | --- | --- | --- |
| albireo-energy | Building Automation Service Contract M | needs_user (questions) | 11/17 | 6 | 0 | 9.9s |
| albireo-energy | Service Coordinator | needs_user (questions) | 11/15 | 4 | 0 | 9.9s |
| amprius | Battery Test Technician | needs_user (questions) | 8/9 | 1 | 0 | 9.9s |
| amprius | Inside Sales Manager | needs_user (questions) | 8/9 | 1 | 0 | 9.9s |
| andromeda-robotics | Business Operations Lead | needs_user (questions) | 8/10 | 2 | 0 | 9.8s |
| andromeda-robotics | Founding Enterprise Sales Executive | needs_user (questions) | 8/10 | 2 | 0 | 10.1s |
| bband-e-1 | Construction Engineering Technician | needs_user (questions) | 6/14 | 8 | 0 | 18.0s |
| bband-e-1 | Master Planner | needs_user (questions) | 6/14 | 8 | 0 | 18.3s |
| bkfengineers | Senior Business Systems Analyst | needs_user (questions) | 8/16 | 8 | 0 | 11.2s |
| bkfengineers | Senior Business Systems Analyst | needs_user (questions) | 8/16 | 8 | 0 | 11.0s |
| credence | Budget Analyst B-1 (WBN) 01.2.10 (Part | needs_user (questions) | 9/38 | 29 | 0 | 19.1s |
| credence | Data Analyst CROWS - 7.56 | needs_user (questions) | 9/37 | 28 | 0 | 18.8s |
| enterprise-electrical | Apprentice Commercial Electrician - Au | needs_user (questions) | 6/15 | 9 | 0 | 10.2s |
| enterprise-electrical | Apprentice Commercial Electrician - Au | needs_user (questions) | 6/15 | 9 | 0 | 10.2s |
| 1000heads | Insights Manager | filled | 6/6 | 0 | 0 | 9.5s |
| 1000heads | Insights Manager | filled | 6/6 | 0 | 0 | 9.8s |
| 1915-south-ashley | In-Store Warehouse Associate | needs_user (questions) | 6/13 | 7 | 0 | 18.8s |
| 1915-south-ashley | Warehouse Associate | needs_user (questions) | 6/12 | 6 | 0 | 18.1s |
| 360dialog-gmbh | Support Specialist (EMEA) - Remote | needs_user (questions) | 4/12 | 8 | 0 | 9.2s |
| 3degrees | Financial Analyst | needs_user (questions) | 8/9 | 1 | 0 | 18.4s |

Values were checked against the fictional profile: every name, email, phone, link, location, work-authorization answer,
salary expectation and notice period came from the profile's own data; nothing else was filled. Raw results:
`scripts/eval/results/workable-live-run1.json`.
