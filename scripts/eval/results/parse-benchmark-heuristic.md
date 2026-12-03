# Resume parsing benchmark — heuristic

29 fixtures (28 parsed, 1 refused by extraction).

| metric                                    | value |
|-------------------------------------------|------|
| roles gold / predicted / matched          | 101 / 81 / 76 |
| roles title p/r/f1                        | 0.877 / 0.703 / 0.780 |
| roles employer p/r/f1                     | 0.910 / 0.703 / 0.793 |
| roles start p/r/f1                        | 0.938 / 0.743 / 0.829 |
| roles end p/r/f1                          | 0.962 / 0.800 / 0.874 |
| education gold / predicted / matched      | 35 / 36 / 33 |
| education degree p/r/f1                   | 0.833 / 0.857 / 0.845 |
| education school p/r/f1                   | 0.818 / 0.771 / 0.794 |
| education start p/r/f1                    | 0.941 / 0.914 / 0.928 |
| education end p/r/f1                      | 0.889 / 0.914 / 0.901 |
| certifications gold / predicted / matched | 35 / 34 / 32 |
| certifications title p/r/f1               | 0.735 / 0.714 / 0.725 |
| certifications org p/r/f1                 | 0.879 / 0.879 / 0.879 |
| certifications start p/r/f1               | 0.906 / 0.853 / 0.879 |
| certifications end p/r/f1                 | 1.000 / 0.970 / 0.985 |
| skills p / r / f1                         | 0.771 / 0.915 / 0.837 |
| dates exact p / r / f1                    | 0.942 / 0.829 / 0.882 |
| dates right-year-wrong-month              | 0 |
| contact accuracy                          | 0.972 |
| entity field micro-F1                     | 0.839 |
| entity points predicted vs gold           | 151 vs 171 |

## Per failure class

- **dates** (7 fixtures): fieldF1 0.834, skills f1 0.903, dates f1 0.871, contact 1.000, roles matched 22/30
- **concurrent** (5 fixtures): fieldF1 0.864, skills f1 0.879, dates f1 0.893, contact 1.000, roles matched 16/23
- **non-tech** (7 fixtures): fieldF1 0.915, skills f1 0.821, dates f1 0.957, contact 0.914, roles matched 21/24
- **education-vs-certs** (3 fixtures): fieldF1 0.945, skills f1 0.667, dates f1 0.956, contact 0.967, roles matched 10/10
- **skills-in-bullets** (3 fixtures): fieldF1 0.978, skills f1 0.500, dates f1 1.000, contact 0.967, roles matched 11/11
- **employer-confusion** (1 fixtures): fieldF1 0.700, skills f1 0.857, dates f1 0.800, contact 1.000, roles matched 2/4
- **contact** (1 fixtures): fieldF1 0.958, skills f1 0.923, dates f1 1.000, contact 1.000, roles matched 3/3
- **structure** (4 fixtures): fieldF1 0.532, skills f1 0.727, dates f1 0.533, contact 0.825, roles matched 3/13
- **layout** (6 fixtures): fieldF1 0.791, skills f1 0.857, dates f1 0.865, contact 1.000, roles matched 14/19
- **noise** (2 fixtures): fieldF1 0.933, skills f1 0.828, dates f1 1.000, contact 1.000, roles matched 7/7
- **extraction** (2 fixtures): fieldF1 0.000, skills f1 1.000, dates f1 0.000, contact 1.000, roles matched 0/3

## Per fixture

| fixture | tags | roles | edu | certs | skills p/r | start p/r | end p/r | contact | err |
|---|---|---|---|---|---|---|---|---|---|
| 01-senior-ic-multipage | dates,concurrent | 4/4 | 1/1 | 2/2 | 0.72/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 02-new-grad | dates | 3/3 | 1/1 | 0/0 | 0.75/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 03-career-changer | dates,non-tech | 3/3 | 2/2 | 1/1 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 04-contractor-gigs | concurrent,dates | 0/7 | 1/1 | 0/0 | 1.00/0.92 | -/0.00 | -/0.00 | 10/10 | - |
| 05-nurse-clinical | non-tech,education-vs-certs,skills-in-bullets | 3/3 | 2/2 | 5/5 | 0.00/0.00 | 1.00/1.00 | 1.00/1.00 | 9/10 | - |
| 06-finance-analyst | non-tech,education-vs-certs | 4/4 | 1/1 | 2/2 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 07-teacher-education | non-tech | 3/3 | 2/2 | 2/2 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 08-season-dates | dates | 3/4 | 1/1 | 0/1 | 0.78/1.00 | 0.50/0.50 | 0.75/0.75 | 10/10 | - |
| 09-overlapping-concurrent | concurrent | 5/5 | 1/1 | 0/0 | 0.89/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 10-employer-product-names | employer-confusion | 2/4 | 1/1 | 3/3 | 0.75/1.00 | 0.50/0.50 | 0.67/0.67 | 10/10 | - |
| 11-bullets-only-skills | skills-in-bullets | 3/3 | 1/1 | 1/1 | 0.67/0.67 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 12-education-vs-certs | education-vs-certs | 3/3 | 1/1 | 1/2 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 13-contact-variants | contact | 3/3 | 1/1 | 2/2 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 14-academic-cv | structure | 0/3 | 3/3 | 0/0 | 1.00/1.00 | -/0.00 | -/0.00 | 9/10 | - |
| 15-no-sections | structure,non-tech | 0/3 | 0/0 | 1/2 | 0.00/- | -/0.00 | -/0.00 | 5/10 | - |
| 16-weird-dates | dates,skills-in-bullets | 5/5 | 1/1 | 1/1 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 17-retail-operations | non-tech | 4/4 | 1/1 | 2/2 | 0.71/0.83 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 18-restaurant-management | non-tech,dates | 4/4 | 1/1 | 2/2 | 1.00/0.80 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 19-markdown-resume | structure | 3/3 | 2/2 | 0/0 | 0.90/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 20-dense-one-paragraph | structure | 0/4 | 0/1 | 1/1 | 0.00/0.00 | -/0.00 | -/0.00 | 9/10 | - |
| 21-promotions-same-employer | concurrent | 3/3 | 1/1 | 2/2 | 0.67/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 22-public-policy | - | 4/4 | 2/2 | 0/0 | 0.83/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 23-twocolumn | layout | 1/3 | 1/1 | 0/0 | 0.55/1.00 | 1.00/0.33 | 1.00/0.33 | 10/10 | - |
| 24-headers-footers | layout,noise | 3/3 | 1/1 | 2/2 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 25-poor-text-layer | extraction,layout | 0/3 | 0/1 | 0/0 | 1.00/1.00 | 0.00/0.00 | 0.00/0.00 | 10/10 | - |
| 26-scanned | extraction | 0/0 | 0/0 | 0/0 | -/- | -/- | -/- | 10/10 | yes |
| 27-multipage-senior | layout,noise,concurrent | 4/4 | 2/2 | 1/1 | 0.78/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 28-classic-docx | layout | 3/3 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 29-layout-table-docx | layout | 3/3 | 1/1 | 1/1 | 0.78/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |

Contact fields missed (field: fixtures): {"fullName":4,"location":1,"city":1,"state":1,"country":1}

Contact false positives (field: fixtures): {}
