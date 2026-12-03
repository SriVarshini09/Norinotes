# Resume parsing benchmark — model

29 fixtures (28 parsed, 1 refused by extraction).

| metric                                    | value |
|-------------------------------------------|------|
| roles gold / predicted / matched          | 101 / 101 / 101 |
| roles title p/r/f1                        | 0.970 / 0.970 / 0.970 |
| roles employer p/r/f1                     | 1.000 / 1.000 / 1.000 |
| roles start p/r/f1                        | 0.970 / 0.970 / 0.970 |
| roles end p/r/f1                          | 0.970 / 0.970 / 0.970 |
| education gold / predicted / matched      | 35 / 35 / 35 |
| education degree p/r/f1                   | 0.971 / 0.971 / 0.971 |
| education school p/r/f1                   | 1.000 / 1.000 / 1.000 |
| education start p/r/f1                    | 0.971 / 0.971 / 0.971 |
| education end p/r/f1                      | 1.000 / 1.000 / 1.000 |
| certifications gold / predicted / matched | 35 / 34 / 34 |
| certifications title p/r/f1               | 0.941 / 0.914 / 0.928 |
| certifications org p/r/f1                 | 0.882 / 0.857 / 0.870 |
| certifications start p/r/f1               | 1.000 / 0.971 / 0.986 |
| certifications end p/r/f1                 | 1.000 / 1.000 / 1.000 |
| skills p / r / f1                         | 0.472 / 0.979 / 0.637 |
| dates exact p / r / f1                    | 0.979 / 0.977 / 0.978 |
| dates right-year-wrong-month              | 5 |
| contact accuracy                          | 1.000 |
| entity field micro-F1                     | 0.973 |
| entity points predicted vs gold           | 170 vs 171 |
| model tokens in / out                     | 53958 / 32497 |
| model spend USD                           | 0.0609 |

## Per failure class

- **dates** (7 fixtures): fieldF1 0.958, skills f1 0.699, dates f1 0.949, contact 1.000, roles matched 30/30
- **concurrent** (5 fixtures): fieldF1 0.993, skills f1 0.756, dates f1 1.000, contact 1.000, roles matched 23/23
- **non-tech** (7 fixtures): fieldF1 0.990, skills f1 0.524, dates f1 1.000, contact 1.000, roles matched 24/24
- **education-vs-certs** (3 fixtures): fieldF1 0.967, skills f1 0.414, dates f1 1.000, contact 1.000, roles matched 10/10
- **skills-in-bullets** (3 fixtures): fieldF1 0.977, skills f1 0.339, dates f1 1.000, contact 1.000, roles matched 11/11
- **employer-confusion** (1 fixtures): fieldF1 0.906, skills f1 0.621, dates f1 1.000, contact 1.000, roles matched 4/4
- **contact** (1 fixtures): fieldF1 1.000, skills f1 0.706, dates f1 1.000, contact 1.000, roles matched 3/3
- **structure** (4 fixtures): fieldF1 0.989, skills f1 0.571, dates f1 0.977, contact 1.000, roles matched 13/13
- **layout** (6 fixtures): fieldF1 0.967, skills f1 0.661, dates f1 0.967, contact 1.000, roles matched 19/19
- **noise** (2 fixtures): fieldF1 0.942, skills f1 0.600, dates f1 0.923, contact 1.000, roles matched 7/7
- **extraction** (2 fixtures): fieldF1 1.000, skills f1 0.923, dates f1 1.000, contact 1.000, roles matched 3/3

## Per fixture

| fixture | tags | roles | edu | certs | skills p/r | start p/r | end p/r | contact | err |
|---|---|---|---|---|---|---|---|---|---|
| 01-senior-ic-multipage | dates,concurrent | 4/4 | 1/1 | 2/2 | 0.76/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 02-new-grad | dates | 3/3 | 1/1 | 0/0 | 0.45/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 03-career-changer | dates,non-tech | 3/3 | 2/2 | 1/1 | 0.65/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 04-contractor-gigs | concurrent,dates | 7/7 | 1/1 | 0/0 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 05-nurse-clinical | non-tech,education-vs-certs,skills-in-bullets | 3/3 | 2/2 | 5/5 | 0.05/0.50 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 06-finance-analyst | non-tech,education-vs-certs | 4/4 | 1/1 | 2/2 | 0.55/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 07-teacher-education | non-tech | 3/3 | 2/2 | 2/2 | 0.40/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 08-season-dates | dates | 4/4 | 1/1 | 0/1 | 0.47/1.00 | 0.50/0.50 | 0.50/0.50 | 10/10 | - |
| 09-overlapping-concurrent | concurrent | 5/5 | 1/1 | 0/0 | 0.89/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 10-employer-product-names | employer-confusion | 4/4 | 1/1 | 3/3 | 0.45/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 11-bullets-only-skills | skills-in-bullets | 3/3 | 1/1 | 1/1 | 0.62/0.89 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 12-education-vs-certs | education-vs-certs | 3/3 | 1/1 | 2/2 | 0.42/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 13-contact-variants | contact | 3/3 | 1/1 | 2/2 | 0.55/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 14-academic-cv | structure | 3/3 | 3/3 | 0/0 | 0.41/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 15-no-sections | structure,non-tech | 3/3 | 0/0 | 2/2 | 0.00/- | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 16-weird-dates | dates,skills-in-bullets | 5/5 | 1/1 | 1/1 | 0.08/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 17-retail-operations | non-tech | 4/4 | 1/1 | 2/2 | 0.50/0.67 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 18-restaurant-management | non-tech,dates | 4/4 | 1/1 | 2/2 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 19-markdown-resume | structure | 3/3 | 2/2 | 0/0 | 0.56/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 20-dense-one-paragraph | structure | 4/4 | 1/1 | 1/1 | 0.44/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 21-promotions-same-employer | concurrent | 3/3 | 1/1 | 2/2 | 0.42/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 22-public-policy | - | 4/4 | 2/2 | 0/0 | 0.56/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 23-twocolumn | layout | 3/3 | 1/1 | 0/0 | 0.38/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 24-headers-footers | layout,noise | 3/3 | 1/1 | 2/2 | 0.38/1.00 | 0.67/0.67 | 0.67/0.67 | 10/10 | - |
| 25-poor-text-layer | extraction,layout | 3/3 | 1/1 | 0/0 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 26-scanned | extraction | 0/0 | 0/0 | 0/0 | -/- | -/- | -/- | 10/10 | yes |
| 27-multipage-senior | layout,noise,concurrent | 4/4 | 2/2 | 1/1 | 0.47/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 28-classic-docx | layout | 3/3 | 1/1 | 0/0 | 0.42/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 29-layout-table-docx | layout | 3/3 | 1/1 | 1/1 | 0.70/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |

Contact fields missed (field: fixtures): {}

Contact false positives (field: fixtures): {}
