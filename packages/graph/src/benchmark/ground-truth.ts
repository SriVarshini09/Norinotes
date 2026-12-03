/**
 * Hand labels for the resume-parsing benchmark. Every resume is synthetic (invented people, employers, numbers,
 * example.com addresses, 555 phone numbers) so no real personal data enters the repository.
 *
 * Conventions:
 * - Dates are what the resume states, at the precision it states: "YYYY-MM" when a month is written, "YYYY" when only
 *   a year or a season is written. `end: null` means the resume says Present (or gives no end).
 * - Role titles are written without employer suffixes ("Cloud Infrastructure Engineer, Google Cloud" is titled
 *   "Cloud Infrastructure Engineer"; the product belongs to the employer field, where a parser must not confuse it).
 * - Skills are exactly what the resume names; implied skills are not labelled, so a parser that infers them loses
 *   precision (measured, not forgiven).
 * - Contact fields the resume does not state are null, and a parser must return null for them.
 * - Tags name the failure class a fixture stresses; the harness rolls scores up per class.
 */

export type GtDate = string | null;
export type GtRole = { employer: string; title: string; start: GtDate; end: GtDate };
export type GtEducation = { school: string | null; degree: string; start: GtDate; end: GtDate };
export type GtCert = { title: string; org: string | null; start: GtDate; end: GtDate };
export type GtContact = {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  github: string | null;
  website: string | null;
  location: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
};
export type GtFixture = {
  id: string;
  format: "txt" | "md" | "pdf" | "docx";
  tags: string[];
  /** Extraction is documented to refuse this file (a scanned PDF with no text layer); scored separately. */
  expectError?: boolean;
  contact: GtContact;
  roles: GtRole[];
  education: GtEducation[];
  certifications: GtCert[];
  skills: string[];
};

const US = "United States";
const c = (
  fullName: string | null, email: string | null, phone: string | null, linkedin: string | null,
  github: string | null, website: string | null, location: string | null, city: string | null, state: string | null,
): GtContact => ({ fullName, email, phone, linkedin, github, website, location, city, state, country: state ? US : null });
const noContact: GtContact = c(null, null, null, null, null, null, null, null, null);

export const GROUND_TRUTH: GtFixture[] = [
  {
    id: "01-senior-ic-multipage", format: "txt", tags: ["dates", "concurrent"],
    contact: c("Marcus Bell", "marcus.bell@example.com", "(206) 555-0177", "https://linkedin.com/in/marcusbell",
      "https://github.com/marcusbell", null, "Seattle, WA", "Seattle", "WA"),
    roles: [
      { employer: "Northwind Retail Group", title: "Staff Engineer, Payments Platform", start: "2021-03", end: null },
      { employer: "Halcyon Systems", title: "Senior Software Engineer", start: "2018-08", end: "2021-02" },
      { employer: "Halcyon Systems", title: "Software Engineer", start: "2016-06", end: "2018-08" },
      { employer: "Bluestone Analytics", title: "Software Engineer", start: "2014-07", end: "2016-05" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. Computer Science", start: "2010", end: "2014" }],
    certifications: [
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2022", end: null },
      { title: "AWS Certified Solutions Architect - Associate", org: null, start: "2020", end: null },
    ],
    skills: ["Go", "TypeScript", "Python", "SQL", "Kubernetes", "Docker", "Terraform", "Kafka", "Flink", "PostgreSQL", "AWS", "Redis", "DynamoDB"],
  },
  {
    id: "02-new-grad", format: "txt", tags: ["dates"],
    contact: c("Riley Chen", "riley.chen@example.com", "(617) 555-0134", null, "https://github.com/rileychen",
      null, "Cambridge, MA", "Cambridge", "MA"),
    roles: [
      { employer: "Palisade Networks", title: "Software Engineering Intern", start: "2025-06", end: "2025-08" },
      { employer: "Palisade Networks", title: "Software Engineering Intern", start: "2024-06", end: "2024-08" },
      { employer: "Tufts University", title: "Teaching Assistant, Data Structures", start: "2024-09", end: "2024-12" },
    ],
    education: [{ school: "Tufts University", degree: "B.S. in Computer Science", start: "2022-09", end: "2026-05" }],
    certifications: [],
    skills: ["Python", "TypeScript", "Go", "PostgreSQL", "Docker", "Git", "pytest", "React", "FastAPI"],
  },
  {
    id: "03-career-changer", format: "txt", tags: ["dates", "non-tech"],
    contact: c("Amara Diallo", "amara.diallo@example.com", "(312) 555-0189", "https://linkedin.com/in/amaradiallo",
      null, null, "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Larkspur Logistics", title: "Junior Software Developer", start: "2025-03", end: null },
      { employer: "Blueprint Bootcamp", title: "Software Engineering Fellow", start: "2024-06", end: "2024-12" },
      { employer: "Eastfield Unified School District", title: "Science Teacher, 9th-12th Grade", start: "2017-08", end: "2024-05" },
    ],
    education: [
      { school: "Roosevelt University", degree: "M.A. in Teaching", start: "2016", end: "2017" },
      { school: "University of Illinois Urbana-Champaign", degree: "B.S. in Chemistry", start: "2012", end: "2016" },
    ],
    certifications: [{ title: "Illinois Professional Educator License", org: null, start: null, end: "2027" }],
    skills: ["JavaScript", "TypeScript", "SQL", "React", "Node.js", "Express", "PostgreSQL", "Git", "Curriculum Design", "Data Analysis", "Excel"],
  },
  {
    id: "04-contractor-gigs", format: "txt", tags: ["concurrent", "dates"],
    contact: c("Devon Marsh", "devon.marsh@example.com", "(512) 555-0119", "https://linkedin.com/in/devonmarsh",
      null, null, "Austin, TX", "Austin", "TX"),
    roles: [
      { employer: "Vantage Health", title: "Data Engineering Contractor", start: "2025-02", end: null },
      { employer: "Osgood Financial", title: "Data Engineering Contractor", start: "2024-09", end: "2025-01" },
      { employer: "Brightpath Media", title: "Analytics Engineer", start: "2024-03", end: "2024-08" },
      { employer: "Vantage Health", title: "Data Engineering Contractor", start: "2023-08", end: "2024-02" },
      { employer: "Kestrel Insurance", title: "Analytics Contractor", start: "2023-01", end: "2023-07" },
      { employer: "Halloway Retail", title: "Data Engineer", start: "2022-06", end: "2022-12" },
      { employer: "Self-employed", title: "Freelance Data Consultant", start: "2022-03", end: "2022-05" },
    ],
    education: [{ school: "Texas State University", degree: "B.A. in Economics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["Airflow", "Snowflake", "dbt", "BigQuery", "Python", "SQL", "PostgreSQL", "Redshift", "S3", "Fivetran", "Looker", "MySQL"],
  },
  {
    id: "05-nurse-clinical", format: "txt", tags: ["non-tech", "education-vs-certs", "skills-in-bullets"],
    contact: c("Tessa Okafor", "tessa.okafor@example.com", "(215) 555-0156", "https://linkedin.com/in/tessaokafor",
      null, null, "Philadelphia, PA", "Philadelphia", "PA"),
    roles: [
      { employer: "Mercy Franklin Hospital", title: "Registered Nurse, ICU (Charge Nurse)", start: "2021-04", end: null },
      { employer: "Bryn Mawr Community Hospital", title: "Registered Nurse, Step-Down Unit", start: "2018-06", end: "2021-03" },
      { employer: "Greenfield Skilled Nursing", title: "Licensed Practical Nurse", start: "2016-07", end: "2018-05" },
    ],
    education: [
      { school: "Villanova University", degree: "M.S. in Nursing (Education Track)", start: "2019", end: "2021" },
      { school: "Temple University", degree: "B.S. in Nursing", start: "2012", end: "2016" },
    ],
    certifications: [
      { title: "Registered Nurse (RN), Pennsylvania", org: null, start: null, end: "2028" },
      { title: "Basic Life Support (BLS)", org: null, start: null, end: null },
      { title: "Advanced Cardiac Life Support (ACLS)", org: null, start: null, end: null },
      { title: "Critical Care Registered Nurse (CCRN)", org: null, start: null, end: "2027-03" },
      { title: "NIH Stroke Scale (NIHSS)", org: null, start: null, end: null },
    ],
    skills: ["CRRT", "Impella"],
  },
  {
    id: "06-finance-analyst", format: "txt", tags: ["non-tech", "education-vs-certs"],
    contact: c("Nathan Cole", "nathan.cole@example.com", "(917) 555-0143", "https://linkedin.com/in/nathancole",
      null, null, "New York, NY", "New York", "NY"),
    roles: [
      { employer: "Parkman Asset Management", title: "Senior Equity Analyst", start: "2022-05", end: null },
      { employer: "Parkman Asset Management", title: "Investment Analyst", start: "2019-07", end: "2022-05" },
      { employer: "Delmore Industrial Group", title: "Corporate Finance Analyst", start: "2017-06", end: "2019-06" },
      { employer: "Delmore Industrial Group", title: "Financial Planning Intern", start: "2016-06", end: "2016-08" },
    ],
    education: [{ school: "Fordham University", degree: "B.S. in Finance", start: "2013", end: "2017" }],
    certifications: [
      { title: "CFA Level II (candidate)", org: null, start: null, end: null },
      { title: "Bloomberg Market Concepts", org: null, start: "2017", end: null },
    ],
    skills: ["Financial Modeling", "Valuation", "Excel", "Python", "SQL", "Bloomberg Terminal", "Capital Markets"],
  },
  {
    id: "07-teacher-education", format: "txt", tags: ["non-tech"],
    contact: c("Grace Halloway", "grace.halloway@example.com", "(614) 555-0128", null, null, null,
      "Columbus, OH", "Columbus", "OH"),
    roles: [
      { employer: "Westlake High School", title: "Assistant Principal", start: "2021-08", end: null },
      { employer: "Westlake High School", title: "Chemistry Teacher", start: "2014-08", end: "2021-07" },
      { employer: "Cedar Valley Middle School", title: "Science Teacher (Americorps)", start: "2012-08", end: "2014-07" },
    ],
    education: [
      { school: "Ohio State University", degree: "M.Ed. in Educational Leadership", start: "2019", end: "2021" },
      { school: "Denison University", degree: "B.A. in Chemistry", start: "2008", end: "2012" },
    ],
    certifications: [
      { title: "Ohio Principal License (5-12)", org: null, start: "2021", end: "2026" },
      { title: "Ohio Teaching License, Chemistry (7-12)", org: null, start: null, end: null },
    ],
    skills: ["Instructional Leadership", "Curriculum Development", "Budget Management", "Restorative Justice", "Google Workspace", "PowerSchool"],
  },
  {
    id: "08-season-dates", format: "txt", tags: ["dates"],
    contact: c("Priya Natarajan", "priya.natarajan@example.com", "(858) 555-0165", null, "https://github.com/pnatarajan",
      null, "San Diego, CA", "San Diego", "CA"),
    roles: [
      { employer: "Copperline Health", title: "Data Analyst", start: "2023-06", end: null },
      { employer: "Fernwood Software", title: "Product Analytics Intern", start: "2023", end: null },
      { employer: "UC San Diego, Rady School", title: "Research Assistant", start: "2021", end: "2023" },
      { employer: "Northgate Outfitters", title: "Marketing Coordinator", start: "2021-01", end: "2021-08" },
    ],
    education: [{ school: "UC San Diego", degree: "B.A. in Economics, Minor in Statistics", start: "2018", end: "2022" }],
    certifications: [{ title: "Certificate in Data Analytics", org: "San Diego Extension Program", start: "2022", end: null }],
    skills: ["SQL", "Python", "Tableau", "R", "Stata", "Excel", "A/B Testing"],
  },
  {
    id: "09-overlapping-concurrent", format: "txt", tags: ["concurrent"],
    contact: c("Jonas Weber", "jonas.weber@example.com", "(720) 555-0192", "https://linkedin.com/in/jonasweber",
      null, "https://jonasweber.dev", "Denver, CO", "Denver", "CO"),
    roles: [
      { employer: "Trailmix Software", title: "Founder & CEO", start: "2024-01", end: null },
      { employer: "Ridgeline Interactive", title: "Senior Backend Engineer", start: "2021-11", end: null },
      { employer: "Ridgeline Interactive", title: "Backend Engineer", start: "2020-03", end: "2021-11" },
      { employer: "Arbor & Lane Consulting", title: "Software Engineer", start: "2018-08", end: "2020-02" },
      { employer: "Haze Studio", title: "Junior Developer", start: "2017-06", end: "2018-07" },
    ],
    education: [{ school: "University of Colorado Boulder", degree: "B.S. in Computer Science", start: "2013", end: "2017" }],
    certifications: [],
    skills: ["Go", "Ruby on Rails", "JavaScript", "Redis", "MySQL", "PHP", "PostgreSQL", "Product Management"],
  },
  {
    id: "10-employer-product-names", format: "txt", tags: ["employer-confusion"],
    contact: c("Sofia Reyes", "sofia.reyes@example.com", "(425) 555-0103", "https://linkedin.com/in/sofiareyes",
      null, null, "Bellevue, WA", "Bellevue", "WA"),
    roles: [
      { employer: "Google", title: "Cloud Infrastructure Engineer", start: "2022-02", end: null },
      { employer: "Microsoft", title: "Site Reliability Engineer", start: "2019-07", end: "2022-01" },
      { employer: "Amazon Web Services", title: "Cloud Support Engineer", start: "2017-09", end: "2019-06" },
      { employer: "Lakeview Systems", title: "Software Engineer", start: "2016-07", end: "2017-08" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. in Computer Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "Google Cloud Certified Professional Cloud Architect", org: null, start: "2023", end: null },
      { title: "AWS Certified SysOps Administrator - Associate", org: null, start: "2018", end: null },
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2020", end: null },
    ],
    skills: ["Kubernetes", "Terraform", "Go", "Java", "Prometheus", "Grafana", "AWS", "Google Cloud", "Azure"],
  },
  {
    id: "11-bullets-only-skills", format: "txt", tags: ["skills-in-bullets"],
    contact: c("Ethan Kowalski", "ethan.kowalski@example.com", "(608) 555-0171", null, "https://github.com/ekowalski",
      null, "Madison, WI", "Madison", "WI"),
    roles: [
      { employer: "Timberline Data", title: "Backend Engineer", start: "2023-01", end: null },
      { employer: "Timberline Data", title: "Software Engineer", start: "2021-01", end: "2022-12" },
      { employer: "Pivotal Games", title: "QA Engineer", start: "2019-05", end: "2020-12" },
    ],
    education: [{ school: "University of Wisconsin-Madison", degree: "B.S. in Computer Science", start: "2015", end: "2019" }],
    certifications: [{ title: "Certified Kubernetes Application Developer (CKAD)", org: null, start: "2022", end: null }],
    skills: ["Kafka", "Flink", "Rust", "PostgreSQL", "Go", "gRPC", "OpenTelemetry", "Python", "pytest"],
  },
  {
    id: "12-education-vs-certs", format: "txt", tags: ["education-vs-certs"],
    contact: c("Lena Fischer", "lena.fischer@example.com", "(404) 555-0126", "https://linkedin.com/in/lenafischer",
      null, null, "Atlanta, GA", "Atlanta", "GA"),
    roles: [
      { employer: "Magnolia Freight", title: "Business Analyst", start: "2022-02", end: null },
      { employer: "AWS re/Start Program", title: "Data Analytics Resident", start: "2021-06", end: "2021-12" },
      { employer: "Harbor Street Dental", title: "Office Manager", start: "2018-06", end: "2021-05" },
    ],
    education: [{ school: "Georgia State University", degree: "B.A. in Economics", start: "2014", end: "2018" }],
    certifications: [
      { title: "AWS Certified Cloud Practitioner", org: null, start: "2022", end: null },
      { title: "Google Data Analytics Professional Certificate", org: null, start: "2021", end: null },
    ],
    skills: ["SQL", "Python", "Power BI", "Tableau", "Excel"],
  },
  {
    id: "13-contact-variants", format: "txt", tags: ["contact"],
    contact: c("Nadia Petrov", "nadia.petrov@example.com", "(646) 555-0188", "https://linkedin.com/in/nadiapetrov",
      "https://github.com/npetrov", "https://nadiapetrov.me", "Brooklyn, NY", "Brooklyn", "NY"),
    roles: [
      { employer: "Hartwell Manufacturing", title: "Accounting Manager", start: "2021-04", end: null },
      { employer: "Bloomfield Retail Group", title: "Senior Accountant", start: "2018-07", end: "2021-03" },
      { employer: "Bloomfield Retail Group", title: "Staff Accountant", start: "2016-08", end: "2018-06" },
    ],
    education: [{ school: "Baruch College", degree: "B.S. in Accounting", start: "2012", end: "2016" }],
    certifications: [
      { title: "Certified Public Accountant (CPA), New York", org: null, start: "2018", end: null },
      { title: "Excel Expert Certification", org: "Microsoft", start: "2020", end: null },
    ],
    skills: ["NetSuite", "Excel", "SQL", "SAP", "ASC 842", "Month-End Close"],
  },
  {
    id: "14-academic-cv", format: "txt", tags: ["structure"],
    contact: c("Ian Osei", "ian.osei@example.com", "(313) 555-0114", null, null, "https://ianosei.example.com",
      "Ann Arbor, MI", "Ann Arbor", "MI"),
    roles: [
      { employer: "University of Michigan, EECS", title: "Postdoctoral Research Fellow", start: "2024-09", end: null },
      { employer: "University of Michigan, CSE", title: "Graduate Research Assistant", start: "2019-09", end: "2024-08" },
      { employer: "Westgate Cloud", title: "Software Engineering Intern", start: "2022-05", end: "2022-08" },
    ],
    education: [
      { school: "University of Michigan", degree: "Ph.D. in Computer Science and Engineering", start: "2019", end: "2024" },
      { school: "University of Michigan", degree: "M.S. in Computer Science", start: null, end: "2019" },
      { school: "Kwame Nkrumah University", degree: "B.Eng. in Computer Engineering", start: "2014", end: "2018" },
    ],
    certifications: [],
    skills: ["Python", "PyTorch", "CUDA", "Kubernetes", "Linux", "C++", "Distributed Systems"],
  },
  {
    id: "15-no-sections", format: "txt", tags: ["structure", "non-tech"],
    contact: c("Walter Briggs", "walter.briggs@example.com", "(713) 555-0157", null, null, null,
      "Houston TX", "Houston", "TX"),
    roles: [
      { employer: "Sabine Field Services", title: "Operations Manager", start: "2018", end: null },
      { employer: "Sabine Field Services", title: "Field Supervisor", start: "2013", end: "2018" },
      { employer: "Gulfline Energy", title: "Rig Operator", start: "2009", end: "2013" },
    ],
    education: [],
    certifications: [
      { title: "H2S/Well Control", org: "IADC", start: "2015", end: null },
      { title: "OSHA 30", org: null, start: "2016", end: null },
    ],
    skills: [],
  },
  {
    id: "16-weird-dates", format: "txt", tags: ["dates", "skills-in-bullets"],
    contact: c("Maya Lindqvist", "maya.lindqvist@example.com", "(303) 555-0163", null, null, null,
      "Denver, CO", "Denver", "CO"),
    roles: [
      { employer: "Fjord Health", title: "Product Designer", start: "2023-09", end: null },
      { employer: "Lark & Co Studio", title: "UI Designer", start: "2021", end: "2023-09" },
      { employer: "Pinehill Media", title: "Junior Designer", start: "2020-01", end: "2021" },
      { employer: "Pinehill Media", title: "Graphic Design Intern", start: "2019-06", end: "2019-08" },
      { employer: "Self-employed", title: "Freelance Illustrator", start: "2018-09", end: "2019-12" },
    ],
    education: [{ school: "Rocky Mountain College of Art + Design", degree: "B.F.A. in Graphic Design", start: "2015", end: "2019" }],
    certifications: [{ title: "Nielsen Norman Group UX Certification", org: null, start: "2022", end: null }],
    skills: ["Figma"],
  },
  {
    id: "17-retail-operations", format: "txt", tags: ["non-tech"],
    contact: c("Rosa Delgado", "rosa.delgado@example.com", "(602) 555-0149", "https://linkedin.com/in/rosadelgado",
      null, null, "Phoenix, AZ", "Phoenix", "AZ"),
    roles: [
      { employer: "Sunbelt Home Goods", title: "Store Manager", start: "2020-03", end: null },
      { employer: "Sunbelt Home Goods", title: "Assistant Store Manager", start: "2017-06", end: "2020-03" },
      { employer: "Copperline Hardware", title: "Department Supervisor, Home Improvement", start: "2013-08", end: "2017-05" },
      { employer: "Copperline Hardware", title: "Sales Associate", start: "2012-06", end: "2013-08" },
    ],
    education: [{ school: "Central High School", degree: "High School Diploma", start: null, end: "2012" }],
    certifications: [
      { title: "OSHA 30", org: null, start: "2019", end: null },
      { title: "ServSafe Food Handler", org: null, start: "2021", end: null },
    ],
    skills: ["Retail Operations", "Inventory Management", "Scheduling", "Visual Merchandising", "Square", "Toast"],
  },
  {
    id: "18-restaurant-management", format: "txt", tags: ["non-tech", "dates"],
    contact: c("Miles Foster", "miles.foster@example.com", "(504) 555-0138", null, null, null,
      "New Orleans, LA", "New Orleans", "LA"),
    roles: [
      { employer: "Bayou Brau Kitchen & Bar", title: "General Manager", start: "2022-02", end: null },
      { employer: "Crescent City Hospitality Group", title: "Assistant General Manager", start: "2019-04", end: "2022-01" },
      { employer: "The Tin Roof", title: "Bar Manager", start: "2016-06", end: "2019-03" },
      { employer: "The Tin Roof", title: "Bartender", start: "2014-08", end: "2016-06" },
    ],
    education: [{ school: "University of New Orleans", degree: "B.A. in Hospitality Management", start: "2010", end: "2014" }],
    certifications: [
      { title: "ServSafe Manager", org: null, start: null, end: "2027-08" },
      { title: "Louisiana Responsible Vendor Permit", org: null, start: "2015", end: null },
    ],
    skills: ["P&L Management", "Scheduling", "Toast", "Wine and Spirits Knowledge", "Staff Training"],
  },
  {
    id: "19-markdown-resume", format: "md", tags: ["structure"],
    contact: c("Ines Moreau", "ines.moreau@example.com", "(857) 555-0168", "https://linkedin.com/in/inesmoreau",
      "https://github.com/inesmoreau", null, "Boston, MA", "Boston", "MA"),
    roles: [
      { employer: "Everline Software", title: "Senior Data Scientist", start: "2022-04", end: null },
      { employer: "Beacon Mutual", title: "Data Scientist", start: "2019-07", end: "2022-04" },
      { employer: "Beacon Mutual", title: "Data Analyst", start: "2018-06", end: "2019-07" },
    ],
    education: [
      { school: "University of Massachusetts Amherst", degree: "M.S. in Statistics", start: "2016", end: "2018" },
      { school: "Smith College", degree: "B.A. in Mathematics", start: "2012", end: "2016" },
    ],
    certifications: [],
    skills: ["Python", "R", "SQL", "XGBoost", "Kafka", "SAS", "Tableau", "dbt", "Snowflake"],
  },
  {
    id: "20-dense-one-paragraph", format: "txt", tags: ["structure"],
    contact: c("Caleb Osei-Bonsu", "caleb.ob@example.com", "(919) 555-0122", "https://linkedin.com/in/calebob",
      null, null, "Durham, NC", "Durham", "NC"),
    roles: [
      { employer: "Quillon Pay", title: "Principal Engineer", start: "2021-03", end: null },
      { employer: "Quillon Pay", title: "Senior Software Engineer", start: "2018-06", end: "2021-03" },
      { employer: "Brightbank", title: "Software Engineer", start: "2016-07", end: "2018-06" },
      { employer: "Brightbank", title: "Software Engineer", start: "2014-08", end: "2016-07" },
    ],
    education: [{ school: "North Carolina State University", degree: "B.S. in Computer Science", start: "2010", end: "2014" }],
    certifications: [{ title: "AWS Certified Developer - Associate", org: null, start: "2019", end: null }],
    skills: ["Java", "Kotlin", "SQL", "Kafka", "PostgreSQL", "Redis", "Event Sourcing", "Payments"],
  },
  {
    id: "21-promotions-same-employer", format: "txt", tags: ["concurrent"],
    contact: c("Owen Takahashi", "owen.takahashi@example.com", "(206) 555-0193", null, "https://github.com/otakahashi",
      null, "Seattle, WA", "Seattle", "WA"),
    roles: [
      { employer: "Meridian Cloud", title: "Senior Software Engineer", start: "2022-04", end: null },
      { employer: "Meridian Cloud", title: "Software Engineer", start: "2019-05", end: "2022-04" },
      { employer: "Cascadia Robotics", title: "Software Engineer", start: "2016-08", end: "2019-05" },
    ],
    education: [{ school: "University of Washington", degree: "B.S. in Electrical Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2021", end: null },
      { title: "AWS Certified Developer - Associate", org: null, start: "2019", end: null },
    ],
    skills: ["Go", "C++", "Kubernetes", "Terraform", "MQTT", "PostgreSQL", "Redis", "Prometheus"],
  },
  {
    id: "22-public-policy", format: "txt", tags: [],
    contact: c("Harper Quinn", "harper.quinn@example.com", "(202) 555-0174", "https://linkedin.com/in/harperquinn",
      null, null, "Washington, DC", "Washington", "DC"),
    roles: [
      { employer: "Office of State Senator R. Whitfield", title: "Legislative Aide, Health Policy", start: "2023-01", end: null },
      { employer: "Potomac Health Nonprofit", title: "Program Coordinator", start: "2020-08", end: "2022-12" },
      { employer: "National Association of Community Health Centers", title: "Health Policy Intern", start: "2019-06", end: "2019-08" },
      { employer: "Whitcomb & Grady LLP", title: "Paralegal", start: "2017-07", end: "2019-06" },
    ],
    education: [
      { school: "Georgetown University", degree: "M.P.P. in Health Policy", start: "2019", end: "2021" },
      { school: "Howard University", degree: "B.A. in Political Science", start: "2013", end: "2017" },
    ],
    certifications: [],
    skills: ["Policy Analysis", "Grant Management", "Stakeholder Engagement", "Tableau", "Legislative Research"],
  },
  {
    id: "23-twocolumn", format: "pdf", tags: ["layout"],
    contact: c("Lena Voss", "lenavoss@example.com", "(415) 555-0127", "https://linkedin.com/in/lenavoss",
      null, null, "San Francisco, CA", "San Francisco", "CA"),
    roles: [
      { employer: "Redwood Analytics", title: "Senior Product Manager", start: "2021-06", end: null },
      { employer: "Clearwater Health", title: "Product Manager", start: "2018-07", end: "2021-06" },
      { employer: "Brightline Tools", title: "Associate Product Manager", start: "2016", end: "2018" },
    ],
    education: [{ school: "UC Davis", degree: "B.A. in Economics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["SQL", "Tableau", "Amplitude", "Figma", "Roadmapping", "A/B Testing"],
  },
  {
    id: "24-headers-footers", format: "pdf", tags: ["layout", "noise"],
    contact: c("Harper Lane", "harper.lane@example.com", "(202) 555-0174", null, null, null,
      "Washington, DC", "Washington", "DC"),
    roles: [
      { employer: "Pinnacle Aerospace", title: "Senior Systems Engineer", start: "2021-01", end: null },
      { employer: "Pinnacle Aerospace", title: "Systems Engineer", start: "2018-07", end: "2021-01" },
      { employer: "Corvid Instruments", title: "Embedded Engineer", start: "2016", end: "2018" },
    ],
    education: [{ school: "Virginia Tech", degree: "B.S. in Aerospace Engineering", start: "2012", end: "2016" }],
    certifications: [
      { title: "CompTIA Security+", org: null, start: "2020", end: null },
      { title: "AWS Cloud Practitioner", org: null, start: "2021", end: null },
    ],
    skills: ["C++", "Python", "Linux", "MQTT", "Git"],
  },
  {
    id: "25-poor-text-layer", format: "pdf", tags: ["extraction", "layout"],
    contact: c("Owen Marsh", "owen.marsh@example.com", "(404) 555-0195", null, null, null,
      "Atlanta, GA", "Atlanta", "GA"),
    roles: [
      { employer: "Peachtree Logistics", title: "Data Engineer", start: "2022-03", end: null },
      { employer: "Holleran Media", title: "Analytics Engineer", start: "2020-06", end: "2022-02" },
      { employer: "Holleran Media", title: "Data Analyst", start: "2019", end: "2020" },
    ],
    education: [{ school: "Georgia Institute of Technology", degree: "B.S. in Statistics", start: "2015", end: "2019" }],
    certifications: [],
    skills: ["SQL", "Python", "dbt", "Snowflake", "Redshift", "Looker"],
  },
  {
    id: "26-scanned", format: "pdf", tags: ["extraction"], expectError: true,
    contact: noContact, roles: [], education: [], certifications: [], skills: [],
  },
  {
    id: "27-multipage-senior", format: "pdf", tags: ["layout", "noise", "concurrent"],
    contact: c("Priya Raghunathan", "priya.raghunathan@example.com", "(408) 555-0111", "https://linkedin.com/in/priyaraghunathan",
      "https://github.com/priyar", null, "San Jose, CA", "San Jose", "CA"),
    roles: [
      { employer: "Northstar Cloud", title: "Senior Engineering Manager", start: "2022-03", end: null },
      { employer: "Northstar Cloud", title: "Engineering Manager", start: "2020-01", end: "2022-03" },
      { employer: "Northstar Cloud", title: "Staff Software Engineer", start: "2018", end: "2020-01" },
      { employer: "Trellis Data", title: "Software Engineer", start: "2015-07", end: "2018" },
    ],
    education: [
      { school: "San Jose State University", degree: "M.S. in Computer Science", start: "2013", end: "2015" },
      { school: "UC Santa Cruz", degree: "B.S. in Computer Science", start: "2009", end: "2013" },
    ],
    certifications: [{ title: "Certified Kubernetes Administrator (CKA)", org: null, start: "2021", end: null }],
    skills: ["Go", "Python", "PostgreSQL", "RocksDB", "Airflow", "Kubernetes", "Terraform"],
  },
  {
    id: "28-classic-docx", format: "docx", tags: ["layout"],
    contact: c("Ava Robinson", "ava.robinson@example.com", "(312) 555-0161", null, null, null,
      "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Fieldbrook Gear", title: "Marketing Manager", start: "2021-05", end: null },
      { employer: "Fieldbrook Gear", title: "Marketing Specialist", start: "2018-08", end: "2021-05" },
      { employer: "Lakeview Apparel", title: "Marketing Coordinator", start: "2016-06", end: "2018-08" },
    ],
    education: [{ school: "DePaul University", degree: "B.A. in Marketing", start: "2012", end: "2016" }],
    certifications: [],
    skills: ["Paid Social", "SEO", "Google Ads", "Mailchimp", "Analytics"],
  },
  {
    id: "29-layout-table-docx", format: "docx", tags: ["layout"],
    contact: c("Marcus Adeyemi", "marcus.adeyemi@example.com", "(773) 555-0182", null, null, null,
      "Chicago, IL", "Chicago", "IL"),
    roles: [
      { employer: "Wicker Park Retail", title: "Analytics Engineer", start: "2022-02", end: null },
      { employer: "Wicker Park Retail", title: "Data Analyst", start: "2020-09", end: "2022-02" },
      { employer: "Bridgeway Health", title: "Data Analyst", start: "2018-07", end: "2020-09" },
    ],
    education: [{ school: "University of Illinois Chicago", degree: "B.S. in Information Systems", start: "2014", end: "2018" }],
    certifications: [{ title: "Google Cloud Certified Professional Data Engineer", org: null, start: "2023", end: null }],
    skills: ["Python", "SQL", "Airflow", "Snowflake", "dbt", "Git", "Tableau"],
  },
];

export const GT_BY_ID = new Map(GROUND_TRUTH.map((g) => [g.id, g]));
