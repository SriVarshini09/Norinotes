# Rippling live dry-fill, run 1

2026-12-01, 18 fresh US postings (posted in the last 7 days) picked from the seeded Rippling boards
through the public board API, prepared and dry-filled with the fictional applicant (`scripts/eval/lib/applicant.mts`,
noModel: every answer the plan would draft or the answer bank would supply stays pending, so the fill numbers are the
floor). The run stops before submit; nothing was sent.

| metric | value |
| --- | --- |
| Postings that reached the form | 18/18 |
| Postings fully handled | 18/18 |
| Required fields on the forms | 132 |
| Required fields filled | 117 (89%) |
| Required fields left to the person | 15 |
| Wrong fills | 0 |

Fully handled = the form was read and filled, and every required field either has a value or is a factual/attestation
question that only the person may answer (citizenship and birth country on the export-controls boards, AI-trap story
questions, follow-ups on optional questions). Run 1 found and fixed two real defects before these numbers: the filler
picked the first location suggestion when none matched the value (it put "California" where a city was asked on one
board; it now refuses an unmatched suggestion and falls back to the typed value), and the plan's slot rules classified a
compound "City, State/Province, & Country" question as the bare state (it now reads it as the whole location).

| company | role | result | required filled | to the person | wrong fills | time |
| --- | --- | --- | --- | --- | --- | --- |
| cintal | CMM Programmer | filled | 7/7 | 0 | 0 | 6.5s |
| cintal | Embedded Linux Engineer (C/C++ & Devic | filled | 8/8 | 0 | 0 | 6.0s |
| conceptplus | Application Security Engineer (Full Sc | needs_user (questions) | 7/8 | 1 | 0 | 6.0s |
| conceptplus | Capture Management Director | filled | 7/7 | 0 | 0 | 6.3s |
| d-wave-quantum | Experimental Physicist II (Quantum Ann | needs_user (questions) | 7/9 | 2 | 0 | 4.0s |
| d-wave-quantum | Global Benefits Specialist II [630] | needs_user (questions) | 6/7 | 1 | 0 | 6.1s |
| dgrsystems | Client Manager - Commercial, Mid-Marke | filled | 6/6 | 0 | 0 | 5.9s |
| dgrsystems | Client Manager - Mid-South Memphis Are | filled | 6/6 | 0 | 0 | 6.1s |
| forterra | 2027 Intern - Electrical Engineer  | needs_user (questions) | 7/11 | 4 | 0 | 6.7s |
| forterra | 2027 Intern - Mechanical Engineer  | needs_user (questions) | 7/11 | 4 | 0 | 6.6s |
| mytra | Business Development Director | filled | 7/7 | 0 | 0 | 6.2s |
| mytra | Deployment Engineer | needs_user (questions) | 5/8 | 3 | 0 | 6.7s |
| nikohealth | Account Executive | filled | 6/6 | 0 | 0 | 6.0s |
| nikohealth | Customer Success Manager, SMB | filled | 7/7 | 0 | 0 | 6.9s |
| north-point-hospitality | Bartender - Part-time - Lavender Rooft | filled | 6/6 | 0 | 0 | 6.6s |
| north-point-hospitality | Bartender - Part-time - Lavender Rooft | filled | 6/6 | 0 | 0 | 6.4s |
| rippling | Account Executive, Accountant Channel  | filled | 6/6 | 0 | 0 | 6.3s |
| rippling | Account Executive, Accountant Channel  | filled | 6/6 | 0 | 0 | 6.0s |

Values were checked against the fictional profile: every name, email, phone, phone country, link, location, work
authorization answer, salary expectation and EEO decline came from the profile's own data; nothing else was filled. Raw
results: `scripts/eval/results/rippling-live-run1.json`.
