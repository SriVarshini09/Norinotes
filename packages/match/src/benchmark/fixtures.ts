import type { EvidencePoint, StoredJobSpec } from "../index.js";

/**
 * The resume x posting fit benchmark (PRE-66): hand-written synthetic postings with hand-labelled candidates, in the
 * house style of packages/graph/src/benchmark (committed fixtures, labels beside them, a pure harness).
 *
 * Everything here is invented: fictional companies, no people anywhere, example wording only. Labels are by hand, from
 * the posting's own must-haves — the same constructive convention the calibration set uses (strong: every must-have
 * evidenced and the years the requirement asks for shown by the points; plausible: same kind of work, at most one level
 * off, one or two must-haves missing; weak: half or more of the must-haves missing; irrelevant: another kind of work).
 * Title-vs-content postings are labelled by their content must-haves, never by their title.
 *
 * Each posting is on somebody's lane (its candidates' laneTitles include titles that match it), so title alignment is
 * not a confounder the benchmark does not mean to measure (the domain-words-in-title postings are the exception: their
 * title, not the candidate, is the bug under test). Every candidate also carries `expectedEvidence` and `expectedGaps`
 * — the must-haves the candidate honestly does and does not evidence — so the harness can audit the scorer's
 * per-requirement evidence, not just the final number.
 */

export const NOW = new Date("2026-12-03T12:00:00Z");

export type FitLabel = "strong" | "plausible" | "weak" | "irrelevant";

export const PERSONAS = ["senior_ic", "new_grad", "career_changer", "contractor", "non_tech"] as const;
export type Persona = (typeof PERSONAS)[number];

/** Scorer behaviours a pair exercises. A pair may carry more than one. */
export const FAILURE_CLASSES = [
  "baseline",
  "phrase-requirement",
  "missing-evidence",
  "transferable-skills",
  "title-vs-content",
  "domain-words-in-title",
  "quality-cap",
] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

export type FitCandidateFixture = {
  id: string;
  persona: Persona;
  label: FitLabel;
  laneTitles: string[];
  points: EvidencePoint[];
  /** The resume text as the profile stores it; the licence/certification word fallback reads it. */
  resumeText?: string | null;
  /** Must-have texts the candidate honestly evidences (the evidence-audit expectation). */
  expectedEvidence: string[];
  /** Must-have texts the candidate must NOT be credited for. */
  expectedGaps: string[];
  tags: FailureClass[];
  note: string;
};

export type FitPostingFixture = {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  descriptionText: string;
  spec: StoredJobSpec;
  laneName: string;
  tags: FailureClass[];
  candidates: FitCandidateFixture[];
};

// ---- builders ---------------------------------------------------------------------------------------------------------

type PointDraft = {
  kind: "role" | "project" | "education" | "certification";
  title: string;
  org: string | null;
  start: string | null;
  end: string | null;
  text: string;
  skills: string[];
  /** Extra keys in scope/metrics raise the scope factor up to 1.0. */
  ownership?: string;
  metrics?: string[];
};

let pointIndex = 0;

function point(d: PointDraft): EvidencePoint {
  const scope: Record<string, unknown> = {};
  if (d.ownership) scope.ownership = d.ownership;
  const metrics: Record<string, unknown> = {};
  for (const [i, m] of (d.metrics ?? []).entries()) metrics[`m${i}`] = m;
  return {
    id: `p${pointIndex++}`, kind: d.kind, title: d.title, org: d.org, startDate: d.start, endDate: d.end,
    text: d.text, skills: d.skills, scope, metrics, embedding: null,
  };
}

const role = (title: string, org: string, start: string, end: string | null, text: string, skills: string[], extra: Partial<PointDraft> = {}): PointDraft =>
  ({ kind: "role", title, org, start, end, text, skills, ownership: extra.ownership ?? "owned the work end to end", ...extra });
const project = (title: string, start: string, end: string | null, text: string, skills: string[], extra: Partial<PointDraft> = {}): PointDraft =>
  ({ kind: "project", title, org: null, start, end, text, skills, ownership: extra.ownership ?? "built it myself", ...extra });
const edu = (title: string, end: string, text = "", skills: string[] = []): PointDraft =>
  ({ kind: "education", title, org: null, start: null, end, text, skills });
const cert = (title: string, end: string | null, text = "", start: string | null = null): PointDraft =>
  ({ kind: "certification", title, org: null, start, end, text, skills: [] });

type SpecDraft = {
  must: Array<[string, number?]>;
  nice?: Array<[string, number?]>;
  skills?: Array<{ name: string; level: "basic" | "working" | "advanced" | "expert"; years: number | null; required: boolean }>;
  seniority: StoredJobSpec["seniority"];
  roleFamily: string;
  yearsMin?: number | null;
  responsibilities?: string[];
};

/** A spec in the stored v1 shape, written by hand for its posting (the model reader's equivalent output, curated). */
function spec(d: SpecDraft): StoredJobSpec {
  const requirementWeights: Record<string, number> = {};
  for (const [t, w] of d.must) requirementWeights[t] = w ?? 1;
  for (const [t, w] of d.nice ?? []) requirementWeights[t] = w ?? 0.4;
  return {
    mustHaves: d.must.map(([t]) => t),
    niceToHaves: (d.nice ?? []).map(([t]) => t),
    skills: d.skills ?? [],
    seniority: d.seniority,
    roleFamily: d.roleFamily,
    yearsMin: d.yearsMin ?? null,
    location: { remote: "hybrid", countries: ["United States"], cities: [] },
    citizenshipRequired: false,
    clearanceRequired: false,
    sponsorship: "unknown",
    responsibilities: d.responsibilities ?? [],
    requirementWeights,
  };
}

const BOILERPLATE =
  `What we offer: competitive pay, good health cover, a real training budget, and a team that reviews work early and often. ` +
  `Our company is an equal opportunity employer; we consider every qualified applicant without regard to any protected status. ` +
  `Background checks follow applicable state law and apply only to final offers. This posting describes duties that are typical, not exhaustive, and the role may change with the team's needs. Benefits depend on the plan you choose and your location.`;

type PostingDraft = SpecDraft & {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  laneName: string;
  tags: FailureClass[];
  /** Optional for stub postings, which carry `bareDescription` instead of a full body. */
  about?: string;
  doing?: string[];
  aboutUs?: string;
  candidates: FitCandidateFixture[];
  /** Full description override for a deliberately stub posting (the quality-cap fixture). */
  bareDescription?: string;
};

/** A posting: its spec and its markdown body share the same requirement texts, so nothing drifts between them. */
export function posting(d: PostingDraft): FitPostingFixture {
  const descriptionText = d.bareDescription ?? [
    "## About the role",
    d.about,
    "",
    "## What you'll do",
    ...(d.doing ?? []).map((b) => `- ${b}`),
    "",
    "## Requirements",
    ...d.must.map(([t]) => `- ${t}`),
    ...(d.nice?.length ? ["", "## Nice to have", ...d.nice.map(([t]) => `- ${t}`)] : []),
    "",
    "## About us",
    d.aboutUs,
    "",
    BOILERPLATE,
  ].join("\n");
  const { id, title, company, location, remote, laneName, tags, candidates, ...rest } = d;
  return { id, title, company, location, remote, descriptionText, laneName, tags, spec: spec(rest), candidates };
}

type CandidateDraft = {
  persona: Persona;
  label: FitLabel;
  laneTitles: string[];
  points: Array<PointDraft>;
  resumeText?: string | null;
  expected: string[];
  gaps: string[];
  tags: FailureClass[];
  note: string;
};

/** A labelled candidate; the id gets the posting prefix so pair ids read like `fb-001-strong`. */
export function cand(postingId: string, d: CandidateDraft): FitCandidateFixture {
  return {
    id: `${postingId}-${d.label}`,
    persona: d.persona,
    label: d.label,
    laneTitles: d.laneTitles,
    points: d.points.map(point),
    resumeText: d.resumeText ?? null,
    expectedEvidence: d.expected,
    expectedGaps: d.gaps,
    tags: d.tags,
    note: d.note,
  };
}

// ---- the fixture set ---------------------------------------------------------------------------------------------------

export const FIT_FIXTURES: FitPostingFixture[] = [
  // fb-001 — baseline backend senior: clean strong, a tenure gap for plausible, clean negative both ways.
  posting({
    id: "fb-001", title: "Senior Backend Engineer", company: "Nimbus Compute", location: "Austin, TX", remote: true,
    laneName: "Backend engineering", tags: ["baseline"],
    about: "Nimbus Compute runs a managed data-pipeline service: industrial customers move plant-floor telemetry to their analytics tools through our ingest edge. The backend team owns that edge, the pipeline orchestration layer, and the customer APIs on top. You would join a team of eight engineers across three time zones.",
    doing: [
      "Design and extend Go services that move hundreds of thousands of events per minute through the ingest edge",
      "Own services through on-call and partner with our SRE group on capacity plans",
      "Review designs, mentor engineers, and write the short design docs kept in the team handbook",
    ],
    aboutUs: "Founded in 2019, working with food-processing and logistics customers across North America, profitable on a small team since 2023.",
    must: [
      ["5+ years of backend engineering experience", 1],
      ["Deep experience with Go", 0.9],
      ["Experience operating large-scale distributed systems in production", 0.8],
      ["Experience with Kubernetes and containerized deployments", 0.8],
    ],
    nice: [["Experience with Kafka or another event streaming platform", 0.4], ["Experience mentoring junior engineers", 0.3]],
    skills: [
      { name: "Go", level: "advanced", years: 5, required: true },
      { name: "Kubernetes", level: "working", years: 3, required: true },
    ],
    seniority: "senior", roleFamily: "backend engineering", yearsMin: 5,
    responsibilities: ["Design and run backend services on a large Kubernetes estate", "Own services through on-call", "Review designs and mentor engineers"],
    candidates: [
      cand("fb-001", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Senior Backend Engineer", "Staff Backend Engineer", "Software Engineer"],
        points: [
          role("Senior Backend Engineer", "Driftlane Systems", "2021-01", null,
            "Tech lead on the parts-ordering API: Go services on Kubernetes handling 40k requests per minute at a p99 under 80 ms. Wrote the on-call runbook and cut paging volume by a third across two quarters.",
            ["go", "kubernetes", "postgresql", "kafka", "docker"], { metrics: ["40k req/min", "p99 80ms"] }),
          role("Backend Engineer", "Coastline Logistics", "2018-03", "2020-12",
            "Built shipment-tracking services in Go backed by PostgreSQL; introduced the first containerized deploys and stood up the team's first Kafka topics.",
            ["go", "postgresql", "docker"]),
        ],
        expected: ["5+ years of backend engineering experience", "Deep experience with Go", "Experience operating large-scale distributed systems in production", "Experience with Kubernetes and containerized deployments"],
        gaps: [],
        tags: ["baseline"],
        note: "Every must-have named and dated; 8+ years backend; on-call, scale and Kubernetes all explicit.",
      }),
      cand("fb-001", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Backend Engineer", "Contract Software Engineer", "Software Engineer"],
        points: [
          role("Backend Engineer, Contract", "Pinebook Retail", "2023-06", "2024-02",
            "Rebuilt the checkout pricing service in Go; owned the rollout behind a feature flag and handled the launch on-call week.",
            ["go", "kubernetes", "docker"]),
          role("Backend Engineer, Contract", "Harbor Ferry Docs", "2024-03", "2024-11",
            "Wrote the document-ingest workers in Go on a Kubernetes cluster; added retries with backoff after the pilot incident review.",
            ["go", "kubernetes", "postgresql"]),
          role("Backend Engineer, Contract", "Meadowbank Rentals", "2025-01", null,
            "Migrating inventory services from a monolith to Go microservices; run the cluster upgrades and the on-call rotation for my services.",
            ["go", "kubernetes", "docker"]),
        ],
        expected: ["Deep experience with Go", "Experience operating large-scale distributed systems in production", "Experience with Kubernetes and containerized deployments"],
        gaps: ["5+ years of backend engineering experience"],
        tags: ["baseline"],
        note: "Go, Kubernetes and production ops evidenced by name; three stints total about 3.9 years, short of the stated 5+.",
      }),
      cand("fb-001", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Software Engineer", "Backend Engineer"],
        points: [
          project("Course scheduling service", "2026-02", "2026-05",
            "Course-scheduling API in Go for my databases course; Postgres-backed, deployed on a single-node cluster for the demo.",
            ["go", "postgresql"]),
          edu("B.S. Computer Science", "2026-05", "concentrations in systems; teaching assistant for the operating-systems course"),
        ],
        expected: [],
        gaps: ["5+ years of backend engineering experience", "Deep experience with Go", "Experience operating large-scale distributed systems in production", "Experience with Kubernetes and containerized deployments"],
        tags: ["baseline"],
        note: "One coursework project; no professional backend tenure, no production operations.",
      }),
      cand("fb-001", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Marketing Manager", "Community Manager"],
        points: [
          role("Marketing Manager", "Little Owl Toys", "2021-05", null,
            "Own the retail marketing calendar and the social channel; grew the newsletter from 2k to 18k subscribers and ran two seasonal campaigns a year.",
            ["email marketing", "social media"]),
          role("Marketing Coordinator", "Cobalt Cleaners", "2019-02", "2021-04",
            "Coordinated paid search and local flyers for nine storefronts; tracked coupon redemption in spreadsheets.",
            ["paid search"]),
        ],
        expected: [],
        gaps: ["5+ years of backend engineering experience", "Deep experience with Go", "Experience operating large-scale distributed systems in production", "Experience with Kubernetes and containerized deployments"],
        tags: ["baseline"],
        note: "Retail marketing history; nothing in this posting's must-haves is present.",
      }),
    ],
  }),

  // fb-002 — phrase must-haves: degree, codebase ownership, communication, shipping. The label is constructive: the
  // strong candidate's points carry the phrases; the scorer's wording path has to find them.
  posting({
    id: "fb-002", title: "Senior Software Engineer", company: "Marlow Systems", location: "Seattle, WA", remote: true,
    laneName: "Software engineering", tags: ["phrase-requirement", "missing-evidence"],
    about: "Marlow Systems builds inventory-planning software for mid-size distributors. The flagship app was written over eight years by a rotating cast; you would help pay down that debt while keeping the release train on schedule. The team is deliberately four engineers and one manager.",
    doing: [
      "Take hard, under-documented areas of the product and make them boring again",
      "Write the short design notes our team keeps for every change past a half-day of work",
      "Pair with teammates in other time zones and write the release notes the support team actually reads",
    ],
    aboutUs: "Marlow Systems has served distributors since 2014 and supports around 900 active customer companies.",
    must: [
      ["Bachelor's degree in Computer Science or equivalent practical experience", 0.8],
      ["Comfortable owning and debugging large, fast-moving codebases", 0.9],
      ["Strong written and verbal communication skills", 0.7],
      ["A track record of shipping reliable software", 0.8],
    ],
    nice: [["Experience mentoring other engineers", 0.4]],
    skills: [
      { name: "TypeScript", level: "advanced", years: 4, required: false },
      { name: "React", level: "working", years: 3, required: false },
      { name: "Node.js", level: "working", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "software engineering", yearsMin: 4,
    responsibilities: ["Own flaky subsystems end to end", "Write design notes and release notes", "Raise the quality bar in reviews"],
    candidates: [
      cand("fb-002", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Senior Software Engineer", "Senior Full Stack Engineer", "Software Engineer"],
        points: [
          role("Senior Full Stack Engineer", "Kelpwire Media", "2020-06", null,
            "Own and debug a large fast-moving codebase: a 240k-line TypeScript monorepo and its Node.js services. Started the team's design-note habit; every release note since 2022 carries my edits, and the checkout error budget has stayed green for six quarters.",
            ["typescript", "node.js", "react", "postgresql"], { metrics: ["240k lines", "6 green quarters"] }),
          edu("B.S. Computer Science", "2019-05", "software engineering focus; capstone on ward-round hand-off software"),
        ],
        expected: ["Bachelor's degree in Computer Science or equivalent practical experience", "Comfortable owning and debugging large, fast-moving codebases", "Strong written and verbal communication skills", "A track record of shipping reliable software"],
        gaps: [],
        tags: ["phrase-requirement", "missing-evidence"],
        note: "Phrases evidenced near-verbatim in the point text; the degree lives in the education point and the resume text.",
        resumeText: "B.S. Computer Science, 2019. Senior Full Stack Engineer at Kelpwire Media since June 2020 - TypeScript monorepo, Node.js services, PostgreSQL.",
      }),
      cand("fb-002", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Software Engineer", "Contract Software Engineer"],
        points: [
          role("Software Engineer, Contract", "Bellhop Storage", "2024-01", "2025-06",
            "Owned the booking calendar inside a large fast-moving codebase of about 120k lines; fixed the double-booking race three prior contractors had left and wrote the design note now pinned in their wiki.",
            ["typescript", "react", "node.js"]),
          role("Software Engineer, Contract", "Sable Books", "2023-02", "2023-11",
            "Ported invoice PDF rendering to TypeScript and kept quality with a set of golden-file tests after the misprint incident.",
            ["typescript", "postgresql"]),
        ],
        expected: ["Comfortable owning and debugging large, fast-moving codebases", "Strong written and verbal communication skills", "A track record of shipping reliable software"],
        gaps: ["Bachelor's degree in Computer Science or equivalent practical experience"],
        tags: ["phrase-requirement"],
        note: "Bootcamp background, no degree; the three phrase must-haves are evidenced; about 2.6 years of contract work keep this plausible.",
      }),
      cand("fb-002", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Software Engineer", "Junior Software Engineer"],
        points: [
          role("Software Engineer Intern", "Tulip Garden Supply", "2026-06", "2026-09",
            "Interned on the ordering dashboard: shipped two internal React screens and wrote the hand-off doc for the third.",
            ["react", "typescript"]),
          edu("B.S. Software Engineering", "2026-06", "senior capstone: a nursery inventory prototype in TypeScript"),
        ],
        expected: ["Bachelor's degree in Computer Science or equivalent practical experience"],
        gaps: ["Comfortable owning and debugging large, fast-moving codebases", "Strong written and verbal communication skills", "A track record of shipping reliable software"],
        tags: ["phrase-requirement"],
        note: "One internship plus coursework; no large codebase, no reliability record at the scale the phrases ask for.",
      }),
      cand("fb-002", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Customer Support Manager", "Support Lead"],
        points: [
          role("Support Manager", "Quilt and Crate", "2022-01", null,
            "Run a seven-person support desk for a home-goods catalog; wrote the macro library the team depends on and cut first-response time from 11 hours to 90 minutes.",
            ["zendesk", "customer support"]),
          role("Support Specialist", "Fernwell Office Supply", "2019-08", "2021-12",
            "Answered and triaged customer tickets; became the go-to for shipping disputes.",
            ["customer support", "order management"]),
        ],
        expected: [],
        gaps: ["Bachelor's degree in Computer Science or equivalent practical experience", "Comfortable owning and debugging large, fast-moving codebases", "Strong written and verbal communication skills", "A track record of shipping reliable software"],
        tags: ["phrase-requirement"],
        note: "Support history; no software work anywhere in the profile.",
      }),
    ],
  }),

  // fb-003 — the domain-words-in-title bug under a frontend target: "Sales" in the title tail is the product domain,
  // not the function. The irrelevant candidate is a real salesperson, the family the misread would point at.
  posting({
    id: "fb-003", title: "Senior Frontend Engineer, AI-Driven Sales Products", company: "Kestrel Retail Cloud", location: "San Francisco, CA", remote: true,
    laneName: "Frontend engineering", tags: ["domain-words-in-title"],
    about: "Kestrel Retail Cloud's merchant portal is the screen retail buyers live in every day. The products team you'd join owns the AI-driven sales guidance surfaces inside it: forecast hints, reorder nudges, and the review screens buyers act on. The frontend guild is nine engineers; this seat owns one product line end to end.",
    doing: [
      "Own the seller-guidance surfaces: design planning, implementation, and the rollout of each release",
      "Push the shared component library forward; your team consumes it more than any other",
      "Pair with two mid-level engineers twice a week on reviews and pairing",
    ],
    aboutUs: "Kestrel Retail Cloud serves 3,000 independent merchants; the product organization is 40 people and the portal team ships weekly.",
    must: [
      ["6+ years building production frontend applications", 1],
      ["Expert-level React and TypeScript", 0.9],
      ["Experience owning a design system or shared component library", 0.8],
      ["Experience mentoring mid-level engineers", 0.7],
    ],
    nice: [["Experience with build tooling such as Vite or Webpack", 0.4]],
    skills: [
      { name: "React", level: "expert", years: 6, required: true },
      { name: "TypeScript", level: "expert", years: 6, required: true },
      { name: "GraphQL", level: "working", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "frontend engineering", yearsMin: 6,
    responsibilities: ["Own guidance surfaces end to end", "Grow the component library", "Mentor mid-level engineers"],
    candidates: [
      cand("fb-003", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Senior Frontend Engineer", "Staff Frontend Engineer", "Frontend Engineer"],
        points: [
          role("Senior Frontend Engineer", "Bluefin Books", "2019-11", null,
            "Own the checkout and search experiences; extracted the shared component library to 14 apps and ran the twice-weekly review clinic for mid-level engineers. React and TypeScript throughout; moved the teams to Vite.",
            ["react", "typescript", "vite", "design systems"], { metrics: ["14 apps", "2 clinics/week"] }),
          role("Frontend Engineer", "Paddlewick Software", "2017-07", "2019-10",
            "Built order-management screens in React/TypeScript; introduced the first tokens-based theming.",
            ["react", "typescript"]),
        ],
        expected: ["6+ years building production frontend applications", "Expert-level React and TypeScript", "Experience owning a design system or shared component library", "Experience mentoring mid-level engineers"],
        gaps: [],
        tags: ["domain-words-in-title"],
        note: "Frontend evidence is complete and current; the product's domain word in the title is not the candidate's function.",
      }),
      cand("fb-003", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Frontend Engineer", "Contract Frontend Engineer"],
        points: [
          role("Frontend Engineer, Contract", "Mosswood Grocers", "2023-04", "2024-04",
            "Owned the loyalty-program screens in React/TypeScript and set up the frontend build tooling the five-person squad still uses.",
            ["react", "typescript", "vite"]),
          role("Frontend Engineer, Contract", "Tidewater Clinics", "2024-05", null,
            "Rebuilt the patient-intake flow in React/TypeScript; also maintain the components each squad depend on.",
            ["react", "typescript", "design systems"]),
        ],
        expected: ["Expert-level React and TypeScript", "Experience owning a design system or shared component library"],
        gaps: ["6+ years building production frontend applications", "Experience mentoring mid-level engineers"],
        tags: ["domain-words-in-title"],
        note: "About 3.7 contract years of React/TypeScript and a design system; short of 6+ years and no mentoring audience.",
      }),
      cand("fb-003", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Frontend Engineer", "Junior Frontend Developer"],
        points: [
          project("Campus dining app", "2026-01", "2026-05", "React Native dining-hours app adopted by 400 students; my first React code in production anywhere.", ["react native", "typescript"]),
          edu("B.A. Cognitive Science", "2026-05", "self-taught web track; two hackathon projects on the side"),
        ],
        expected: [],
        gaps: ["6+ years building production frontend applications", "Expert-level React and TypeScript", "Experience owning a design system or shared component library", "Experience mentoring mid-level engineers"],
        tags: ["domain-words-in-title"],
        note: "One small App and coursework; none of the four must-haves is evidenced.",
      }),
      cand("fb-003", {
        persona: "senior_ic", label: "irrelevant",
        laneTitles: ["Enterprise Account Executive", "Account Executive"],
        points: [
          role("Enterprise Account Executive", "Larchmont Data", "2020-02", null,
            "Carry a 2.4M dollar new-logo quota across logistics accounts; 118 percent of plan the last two years. Salesforce is my system of record.",
            ["salesforce", "enterprise sales", "negotiation"], { metrics: ["2.4M quota", "118% of plan"] }),
          role("Account Executive", "Slate & Sons Industrial", "2017-06", "2020-01",
            "Closed mid-market deals 30k to 300k dollars; built the outbound motion that produced my first year pipeline.",
            ["sales"]),
        ],
        expected: [],
        gaps: ["6+ years building production frontend applications", "Expert-level React and TypeScript", "Experience owning a design system or shared component library", "Experience mentoring mid-level engineers"],
        tags: ["domain-words-in-title"],
        note: "A genuine sales rep - the family the title's domain words could be misread as. Not a frontend candidate by any content.",
      }),
    ],
  }),

  // fb-004 — the calibration diagnosis's concrete case, kept as a fixture: "Senior Product Manager, AI-Driven Sales
  // Solutions" against a product-management target.
  posting({
    id: "fb-004", title: "Senior Product Manager, AI-Driven Sales Solutions", company: "Quillwave Analytics", location: "Chicago, IL", remote: true,
    laneName: "Product management", tags: ["domain-words-in-title"],
    about: "Quillwave Analytics sells a forecasting product to distributor sales leaders. This seat owns the assistant that drafts reorder recommendations for their reps: the AI-driven sales solutions line. You will own the roadmap, the metric set, and the narrative with engineering.",
    doing: [
      "Own the roadmap for the reorder-assistant line: discovery, priorities, and the metric set",
      "Work with two engineers and a designer as a standing trio; write the specs and own the launch",
      "Report weekly on adoption and lift with the analytics partner, in the product's own dashboards",
    ],
    aboutUs: "Quillwave Analytics has 700 distributor customers; the product organization is 12 people.",
    must: [
      ["5+ years of product management experience", 1],
      ["Experience shipping B2B SaaS products end to end", 0.9],
      ["Experience defining and tracking product metrics", 0.8],
      ["Comfortable partnering directly with engineering and design", 0.7],
    ],
    skills: [
      { name: "SQL", level: "basic", years: null, required: false },
      { name: "Figma", level: "working", years: null, required: false },
      { name: "Amplitude", level: "working", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "product management", yearsMin: 5,
    responsibilities: ["Own the reorder-assistant roadmap", "Run the standing trio with engineering and design", "Own the adoption and lift metric set"],
    candidates: [
      cand("fb-004", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Senior Product Manager", "Product Manager"],
        points: [
          role("Senior Product Manager", "Aldergate Software", "2021-03", null,
            "Own the reorder-advice module of a B2B SaaS catalog: shipped the assistant, the adoption dashboard, and the pricing change behind it. Write the specs, run the trio with engineering and design, and track lift in Amplitude against a 9 percent reorder-rate target.",
            ["sql", "amplitude", "figma", "product strategy"], { metrics: ["9% reorder lift", "700 accounts"] }),
          role("Technical Product Manager", "Brackenfell Supply", "2018-07", "2021-02",
            "Owned the procurement integration surface end to end; shipped three releases a year with a 40k-user base.",
            ["jira", "sql"]),
        ],
        expected: ["5+ years of product management experience", "Experience shipping B2B SaaS products end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        gaps: [],
        tags: ["domain-words-in-title"],
        note: "PM evidence complete; the title's domain words name the product line, not the candidate's function.",
      }),
      cand("fb-004", {
        persona: "career_changer", label: "plausible",
        laneTitles: ["Product Manager", "Data Product Manager"],
        points: [
          role("Data Analyst", "Ridgewalk Insurance", "2020-06", "2024-02",
            "Analyst on claims operations: built the executive dashboard in Tableau and the SQL models under it; sat in on the product trio from 2023.",
            ["sql", "tableau"]),
          role("Product Manager", "Ridgewalk Insurance", "2024-03", null,
            "Moved onto the claims product team as PM: shipped the intake redesign and its adoption metrics with the analytics partner.",
            ["figma", "amplitude", "product strategy"], { metrics: ["31% fewer hand-offs"] }),
        ],
        expected: ["Experience shipping B2B SaaS products end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        gaps: ["5+ years of product management experience"],
        tags: ["domain-words-in-title", "transferable-skills"],
        note: "Two and a half years as PM after analyst years; short of the 5+ PM requirement, otherwise evidenced.",
      }),
      cand("fb-004", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Associate Product Manager", "Product Strategist"],
        points: [
          role("Associate Product Manager", "Wrenfield Apps", "2025-07", null,
            "APM on a consumer habit app: own the onboarding funnel metrics and two shipped experiments in Amplitude.",
            ["amplitude", "figma"]),
        ],
        expected: ["Experience defining and tracking product metrics"],
        gaps: ["5+ years of product management experience", "Experience shipping B2B SaaS products end to end", "Comfortable partnering directly with engineering and design"],
        tags: ["domain-words-in-title"],
        note: "One consumer APM year; B2B shipping and the partnership phrase are absent.",
      }),
      cand("fb-004", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Paralegal", "Legal Assistant"],
        points: [
          role("Paralegal", "Hollis & Marsh", "2021-08", null,
            "Prepare filings and discovery indexes for employment cases; ran the document-review training for two summers of interns.",
            ["legal research", "e-discovery"]),
          role("Legal Assistant", "Crane Port LLP", "2019-05", "2021-07", "Managed calendars, filings and client intake for a four-partner practice.", ["office administration"]),
        ],
        expected: [],
        gaps: ["5+ years of product management experience", "Experience shipping B2B SaaS products end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        tags: ["domain-words-in-title"],
        note: "Legal support history; no product work.",
      }),
    ],
  }),

  // fb-005 — title-vs-content: the title says "Software Engineer", the content is an analytics engineering job.
  // Labels follow the content must-haves; the strong candidate keeps a realistic two-track lane.
  posting({
    id: "fb-005", title: "Software Engineer", company: "Gardenpoint Logistics", location: "Denver, CO", remote: false,
    laneName: "Software engineering", tags: ["title-vs-content"],
    about: "Gardenpoint Logistics needs a second engineer for the metrics platform that feeds every ops dashboard in the company. Despite the generic title, the work is analytics engineering: you own the dbt models under the ops dashboards, the warehouse layers beneath them, and the definitions the business argues over.",
    doing: [
      "Own the dbt model layer: tests, lineage, and the definitions the operations teams argue over",
      "Keep the nightly warehouse build honest: cost, freshness, and failure alerts",
      "Work directly with ops managers to turn vague asks into metric definitions",
    ],
    aboutUs: "Gardenpoint Logistics runs three fulfillment centers in the Mountain West; the data team is this role plus one senior analytics engineer.",
    must: [
      ["3+ years writing SQL in a production data environment", 1],
      ["Experience building data models with dbt or a similar tool", 0.9],
      ["Experience operating a modern data warehouse (Snowflake, BigQuery, or Redshift)", 0.8],
      ["Comfortable working with stakeholders to define metrics", 0.7],
    ],
    nice: [["Experience with Looker or a similar BI tool", 0.5]],
    skills: [
      { name: "SQL", level: "advanced", years: 3, required: true },
      { name: "dbt", level: "working", years: 2, required: true },
      { name: "Snowflake", level: "working", years: null, required: false },
    ],
    seniority: "mid", roleFamily: "analytics engineering", yearsMin: 3,
    responsibilities: ["Own the dbt model layer", "Run the nightly warehouse build", "Define metrics with operations stakeholders"],
    candidates: [
      cand("fb-005", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Software Engineer", "Analytics Engineer", "Data Engineer"],
        points: [
          role("Analytics Engineer", "Prairie Bazaar", "2022-05", null,
            "Own the dbt layer under the merchandising dashboards: 240 models, tests on the money tables, and the Snowflake cost controls that cut the bill 30 percent. Write each metric definition with its ops owner before it merges.",
            ["sql", "dbt", "snowflake", "looker"], { metrics: ["240 models", "30% cost cut"] }),
          role("Software Engineer", "Vangate Tools", "2019-08", "2022-04",
            "Full-stack work on internal tools; introduced me to SQL on real data volume.",
            ["typescript", "postgresql", "react"]),
        ],
        expected: ["3+ years writing SQL in a production data environment", "Experience building data models with dbt or a similar tool", "Experience operating a modern data warehouse (Snowflake, BigQuery, or Redshift)", "Comfortable working with stakeholders to define metrics"],
        gaps: [],
        tags: ["title-vs-content"],
        note: "Content match is complete; the generic title underdescribes the job, and the lane keeps both names the candidate goes by.",
      }),
      cand("fb-005", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Senior Data Analyst", "Data Analyst"],
        points: [
          role("Senior Data Analyst", "Hollander Foods", "2021-04", null,
            "Analyst on supply planning: own the SQL models behind the weekly ops review, query the Snowflake warehouse directly, and run the metric-definition sessions with plant managers.",
            ["sql", "snowflake", "tableau"]),
        ],
        expected: ["3+ years writing SQL in a production data environment", "Experience operating a modern data warehouse (Snowflake, BigQuery, or Redshift)", "Comfortable working with stakeholders to define metrics"],
        gaps: ["Experience building data models with dbt or a similar tool"],
        tags: ["title-vs-content", "transferable-skills"],
        note: "Five analyst years with SQL and warehouse work; dbt modelling, the one tool this seat needs to own, is absent.",
      }),
      cand("fb-005", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Web Developer", "Full Stack Engineer"],
        points: [
          project("Entitlement tracker", "2026-03", "2026-08", "Bootcamp capstone: a Next.js tracker with a small Postgres layer and row-level auth; about 900 lines.", ["typescript", "next.js", "postgresql"]),
          edu("Certificate, Full Stack Web Development", "2026-03", "12-week bootcamp, part-time evening track"),
        ],
        expected: [],
        gaps: ["3+ years writing SQL in a production data environment", "Experience building data models with dbt or a similar tool", "Experience operating a modern data warehouse (Snowflake, BigQuery, or Redshift)", "Comfortable working with stakeholders to define metrics"],
        tags: ["title-vs-content"],
        note: "Bootcamp project work; no production data environment and none of the warehouse experience.",
      }),
      cand("fb-005", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["High School Teacher", "STEM Teacher"],
        points: [
          role("STEM Teacher", "Maple Ridge High", "2019-08", null,
            "Teach algebra and coding for credit; sponsor the robotics club, which placed third at the district meet this year.",
            ["curriculum development", "classroom instruction"]),
        ],
        expected: [],
        gaps: ["3+ years writing SQL in a production data environment", "Experience building data models with dbt or a similar tool", "Experience operating a modern data warehouse (Snowflake, BigQuery, or Redshift)", "Comfortable working with stakeholders to define metrics"],
        tags: ["title-vs-content"],
        note: "Teaching history; the generic title invites families the content never named.",
      }),
    ],
  }),

  // fb-006 — title-vs-content, reverse case: the title says customer success, the content is a quota-carrying closers seat.
  posting({
    id: "fb-006", title: "Customer Success Manager", company: "Beaconpipe", location: "New York, NY", remote: false,
    laneName: "Enterprise sales", tags: ["title-vs-content"],
    about: "Beaconpipe's mid-market book is growing faster than it closes. This seat, titled customer success manager on the org chart, carries its own expansion and renewal number for a book of sixty manufacturing plants, and opens new seats inside accounts nobody owns yet.",
    doing: [
      "Carry the expansion-and-renewal number for a sixty-account book of plant operators",
      "Run the renewal and upgrade cycle with plant managers and their finance partners",
      "Open new seats inside accounts nobody owns yet, demoing the beacon platform yourself",
    ],
    aboutUs: "Beaconpipe sells a monitoring platform to industrial plants; the go-to-market team is eleven people, and this seat reports to the VP sales.",
    must: [
      ["4+ years of quota-carrying SaaS sales experience", 1],
      ["Consistent over-quota attainment you can show with numbers", 0.9],
      ["Experience landing and growing accounts with VP-level buyers", 0.8],
      ["Comfortable running a full sales cycle from demo to close", 0.8],
    ],
    nice: [["Experience with Salesforce CRM as the system of record", 0.4]],
    skills: [
      { name: "Salesforce", level: "working", years: null, required: false },
      { name: "negotiation", level: "working", years: null, required: false },
    ],
    seniority: "mid", roleFamily: "sales", yearsMin: 4,
    responsibilities: ["Carry the expansion number for the book", "Run renewals and upgrades", "Open new seats in unowned accounts"],
    candidates: [
      cand("fb-006", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Account Executive", "Customer Success Manager"],
        points: [
          role("Account Executive, Expansion", "Slate Industrial Software", "2022-03", null,
            "Carry a 1.1M dollar expansion quota over 45 plants; 116 and 112 percent of plan the last two renewals. I run the cycle from demo through close with VP-level buyers and keep everything in Salesforce.",
            ["salesforce", "negotiation", "account management"], { metrics: ["1.1M quota", "116% / 112%"] }),
          role("Account Executive", "Meridian Ticketing", "2019-09", "2022-02",
            "Mid-market AE: 8 new logos, 96 to 103 percent attainment across three years.",
            ["sales", "salesforce"]),
        ],
        expected: ["4+ years of quota-carrying SaaS sales experience", "Consistent over-quota attainment you can show with numbers", "Experience landing and growing accounts with VP-level buyers", "Comfortable running a full sales cycle from demo to close"],
        gaps: [],
        tags: ["title-vs-content"],
        note: "The content is a sales seat and the candidate is a proven closer; the title would mislead a title-only read.",
      }),
      cand("fb-006", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Account Executive", "Territory Sales Manager"],
        points: [
          role("Territory Sales Manager", "Foxglove Packaging", "2024-06", null,
            "Own a two-state territory for a packaging vendor: quote, negotiate, and close 600k a year against a 500k target.",
            ["sales", "negotiation"]),
          role("Sales Representative, Contract", "Antler Office Supply", "2022-09", "2024-05",
            "Business-to-business office accounts; hit 101 and 108 percent in my two full years.",
            ["sales"]),
        ],
        expected: ["Consistent over-quota attainment you can show with numbers", "Experience landing and growing accounts with VP-level buyers", "Comfortable running a full sales cycle from demo to close"],
        gaps: ["4+ years of quota-carrying SaaS sales experience"],
        tags: ["title-vs-content", "transferable-skills"],
        note: "Closing record is real but the field is packaging and office supply: about 3.7 years, none of it SaaS, and VP buyers are thinner here.",
      }),
      cand("fb-006", {
        persona: "senior_ic", label: "weak",
        laneTitles: ["Customer Success Manager", "Technical Account Manager"],
        points: [
          role("Technical Account Manager", "Lantern Reliability", "2021-02", null,
            "Own 22 enterprise accounts through adoption reviews and renewal support; run the quarterly success plan with each account's directors.",
            ["customer success", "onboarding", "account management"]),
        ],
        expected: [],
        gaps: ["4+ years of quota-carrying SaaS sales experience", "Consistent over-quota attainment you can show with numbers", "Experience landing and growing accounts with VP-level buyers", "Comfortable running a full sales cycle from demo to close"],
        tags: ["title-vs-content"],
        note: "A real CSM: overlaps the title completely and the content almost not at all.",
      }),
      cand("fb-006", {
        persona: "new_grad", label: "irrelevant",
        laneTitles: ["Backend Engineer", "Software Engineer"],
        points: [
          role("Backend Engineer", "Osson Devices", "2025-07", null,
            "First engineer year on the device-telemetry ingest; Go services and the Postgres schemas behind them.",
            ["go", "postgresql"]),
          edu("B.S. Computer Engineering", "2025-05", "embedded systems focus"),
        ],
        expected: [],
        gaps: ["4+ years of quota-carrying SaaS sales experience", "Consistent over-quota attainment you can show with numbers", "Experience landing and growing accounts with VP-level buyers", "Comfortable running a full sales cycle from demo to close"],
        tags: ["title-vs-content"],
        note: "Engineering new grad; no sales record.",
      }),
    ],
  }),

  // fb-007 — transferable-skills inside one family ladder: a backend developer with real on-call adjacency against an
  // SRE seat; the sysadmin version of this candidate scores differently by design and is recorded as weak.
  posting({
    id: "fb-007", title: "Site Reliability Engineer", company: "Foothill Systems", location: "Portland, OR", remote: true,
    laneName: "SRE and DevOps", tags: ["transferable-skills"],
    about: "Foothill Systems' traffic doubled twice in two years and the reliability practice is one person short. This seat owns the error budgets and the automation that keeps them: capacity, alerts, and the postmortem habit.",
    doing: [
      "Own the error budgets for the order path and the automation that protects them",
      "Keep the alert catalogue honest: every page worth answering, every wrong page removed",
      "Write and drive postmortems to the fix, not to the blame",
    ],
    aboutUs: "Foothill Systems serves regional grocers with the ordering stack behind 2,100 storefronts; the platform group is six engineers.",
    must: [
      ["5+ years operating production systems", 1],
      ["Deep experience with Kubernetes at scale", 0.9],
      ["Experience with an observability stack (Prometheus, Grafana, Datadog, or similar)", 0.8],
      ["Track record of improving reliability after incidents", 0.8],
    ],
    nice: [["Terraform experience", 0.4]],
    skills: [
      { name: "Kubernetes", level: "advanced", years: 3, required: true },
      { name: "Prometheus", level: "working", years: null, required: false },
      { name: "Terraform", level: "basic", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "site reliability engineering", yearsMin: 5,
    responsibilities: ["Own error budgets for order traffic", "Keep the alert catalogue honest", "Drive postmortems to the fix"],
    candidates: [
      cand("fb-007", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Site Reliability Engineer", "DevOps Engineer", "Platform Engineer"],
        points: [
          role("Site Reliability Engineer", "Appleville Commerce", "2020-08", null,
            "Own the order-path error budget for 1,200 storefront instances: capacity plans, the Prometheus/Grafana alert catalogue, and the postmortem habit that took pager load from 60 to 14 a month. Kubernetes at 900 nodes.",
            ["kubernetes", "prometheus", "grafana", "go", "terraform"], { metrics: ["900 nodes", "60 to 14 pages/mo"] }),
          role("DevOps Engineer", "Cartwheel Delivery", "2018-01", "2020-07",
            "Built the CI/CD estate and the first Kubernetes clusters; wrote the on-call escalation tree still in use.",
            ["kubernetes", "terraform", "prometheus"]),
        ],
        expected: ["5+ years operating production systems", "Deep experience with Kubernetes at scale", "Experience with an observability stack (Prometheus, Grafana, Datadog, or similar)", "Track record of improving reliability after incidents"],
        gaps: [],
        tags: ["baseline"],
        note: "SRE evidence complete: scale, observability by name, and the after-the-incident phrase carried by the paging numbers.",
      }),
      cand("fb-007", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Backend Engineer", "Senior Software Engineer"],
        points: [
          role("Senior Backend Engineer", "Tramline Health", "2021-06", null,
            "Backend owner of the scheduling service: joined the pager after the 2023 outage, ran my services' response to the next two incidents, and moved us onto the platform team's Kubernetes standards with real Prometheus dashboards.",
            ["go", "kubernetes", "prometheus", "postgresql"]),
          role("Backend Engineer", "Fernline Education", "2018-07", "2021-05",
            "Python and Go services; on-call for my own code from my second month.",
            ["python", "go", "postgresql"]),
        ],
        expected: ["5+ years operating production systems", "Deep experience with Kubernetes at scale", "Experience with an observability stack (Prometheus, Grafana, Datadog, or similar)", "Track record of improving reliability after incidents"],
        gaps: [],
        tags: ["transferable-skills"],
        note: "A backend developer who joined the pager for real and can show each must-have from service ownership; the reliability depth is the honest gap the score should reflect.",
      }),
      cand("fb-007", {
        persona: "senior_ic", label: "weak",
        laneTitles: ["Backend Engineer", "Software Engineer"],
        points: [
          role("Senior Software Engineer", "Kettleman Apps", "2019-09", null,
            "Application code only: feature work across two product lines in Go; Kubernetes exists here but I have never run it.",
            ["go", "postgresql", "react"]),
        ],
        expected: [],
        gaps: ["5+ years operating production systems", "Deep experience with Kubernetes at scale", "Experience with an observability stack (Prometheus, Grafana, Datadog, or similar)", "Track record of improving reliability after incidents"],
        tags: ["transferable-skills"],
        note: "Application-only backend work; the operating evidence the seat asks for is absent.",
      }),
      cand("fb-007", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Office Manager", "Facilities Coordinator"],
        points: [
          role("Office Manager", "Wrenfield Dental", "2020-10", null,
            "Run the front office for a four-chair practice: scheduling, supplies, and the vendor list for equipment service.",
            ["scheduling", "vendor management"]),
        ],
        expected: [],
        gaps: ["5+ years operating production systems", "Deep experience with Kubernetes at scale", "Experience with an observability stack (Prometheus, Grafana, Datadog, or similar)", "Track record of improving reliability after incidents"],
        tags: ["transferable-skills"],
        note: "Office administration only.",
      }),
    ],
  }),

  // fb-008 — transferable-skills the other direction: a senior data analyst against a data science seat.
  posting({
    id: "fb-008", title: "Data Scientist, Growth", company: "Halcyon Retail", location: "New York, NY", remote: true,
    laneName: "Data science", tags: ["transferable-skills"],
    about: "Halcyon Retail's growth org decides where every acquisition dollar goes. This seat owns the experiment engine: design, readouts, and the model that ranks test ideas by expected lift.",
    doing: [
      "Design and read out the growth team's experiments, end to end and on deadline",
      "Own the model that ranks test ideas; keep it honest against realized lift",
      "Explain every readout to the growth leads in plain numbers",
    ],
    aboutUs: "Halcyon Retail is a 12-year-old marketplace for outdoor gear; the data org is five people and this is its second DS seat.",
    must: [
      ["4+ years of applied statistics or experimentation work", 1],
      ["Advanced SQL", 0.9],
      ["Experience building models in Python (pandas, scikit-learn)", 0.8],
      ["Strong communication to non-technical partners", 0.7],
    ],
    nice: [["dbt experience", 0.4]],
    skills: [
      { name: "SQL", level: "advanced", years: 4, required: true },
      { name: "Python", level: "advanced", years: 3, required: true },
    ],
    seniority: "senior", roleFamily: "data science", yearsMin: 4,
    responsibilities: ["Design and read out experiments", "Own the test-ideation model", "Explain readouts plainly"],
    candidates: [
      cand("fb-008", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Data Scientist", "Senior Data Scientist"],
        points: [
          role("Data Scientist", "Fenwick Travel", "2021-10", null,
            "Own the growth experiment engine: 60 tests a year, from designs to readouts, with the lift-ranking model in pandas and scikit-learn beating the manual queue by 19 percent realized lift. Write plain-English readouts for every test.",
            ["sql", "python", "pandas", "scikit-learn", "ab testing"], { metrics: ["60 tests/yr", "19% lift"] }),
          role("Junior Data Scientist", "Marten Analytics", "2019-07", "2021-09",
            "Support analyses for two client accounts; ran my first three experiments solo there.",
            ["sql", "python", "statistics"]),
        ],
        expected: ["4+ years of applied statistics or experimentation work", "Advanced SQL", "Experience building models in Python (pandas, scikit-learn)", "Strong communication to non-technical partners"],
        gaps: [],
        tags: ["baseline"],
        note: "Full DS evidence: experiments, SQL, the named Python stack, and partner-facing writing.",
      }),
      cand("fb-008", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Senior Data Analyst", "Data Analyst"],
        points: [
          role("Senior Data Analyst", "Hollander Foods", "2021-04", null,
            "Design the promotion tests with the growth team: SQL end to end, from event tables to readouts, and the plain-language readout deck the VPs quote back.",
            ["sql", "tableau", "ab testing"]),
        ],
        expected: ["4+ years of applied statistics or experimentation work", "Advanced SQL", "Strong communication to non-technical partners"],
        gaps: ["Experience building models in Python (pandas, scikit-learn)"],
        tags: ["transferable-skills"],
        note: "Analyst with genuine experimentation and SQL; model-building in Python is the honest gap.",
      }),
      cand("fb-008", {
        persona: "career_changer", label: "weak",
        laneTitles: ["BI Developer", "Business Intelligence Analyst"],
        points: [
          role("BI Developer", "Sunspun Grocers", "2022-02", null,
            "Own the sales dashboard suite in Power BI and the SQL views under them; quarterly refresh schedules are my responsibility.",
            ["sql", "power bi"]),
        ],
        expected: ["Advanced SQL"],
        gaps: ["4+ years of applied statistics or experimentation work", "Experience building models in Python (pandas, scikit-learn)", "Strong communication to non-technical partners"],
        tags: ["transferable-skills"],
        note: "Dashboard delivery, no experimentation or modelling.",
      }),
      cand("fb-008", {
        persona: "senior_ic", label: "irrelevant",
        laneTitles: ["Senior Backend Engineer", "Backend Engineer"],
        points: [
          role("Staff Backend Engineer", "Redwood Retail Systems", "2019-05", null,
            "Own the order pipeline: Go services, Postgres, and the nightly batch that feeds forecasting. Mentored four engineers through promotion.",
            ["go", "postgresql", "kafka"]),
        ],
        expected: [],
        gaps: ["4+ years of applied statistics or experimentation work", "Advanced SQL", "Experience building models in Python (pandas, scikit-learn)", "Strong communication to non-technical partners"],
        tags: ["transferable-skills"],
        note: "Backend engineering; merely sharing SQL with the analytics profile does not make this person a data scientist.",
      }),
    ],
  }),

  // fb-009 — missing-evidence on the licence path: the strong nurse's licence and clinical certs exist only in the
  // resume text, never in a point, so the resume-text word fallback is the only route to them.
  posting({
    id: "fb-009", title: "Registered Nurse, Medical-Surgical", company: "Cedar Bluff Regional Hospital", location: "Saint Cloud, MN", remote: false,
    laneName: "Nursing", tags: ["missing-evidence", "phrase-requirement"],
    about: "Cedar Bluff Regional is expanding its medical-surgical floors by two units. This seat is a staff RN on those units with charge coverage roughly one week in six.",
    doing: [
      "Carry a five-patient med-surg assignment and precept two new grads a year",
      "Take charge week coverage on a rotating basis, including the bed-huddle each morning",
      "Keep the Epic documentation current by end of shift, every shift",
    ],
    aboutUs: "Cedar Bluff Regional is a 240-bed regional referral hospital; nursing staff run three med-surg units today.",
    must: [
      ["Current Minnesota RN license or compact equivalent", 1],
      ["2+ years of acute care nursing experience", 1],
      ["BLS and ACLS certifications", 0.8],
      ["Graduate of an accredited nursing program (BSN preferred)", 0.7],
    ],
    nice: [["Experience with Epic in an acute care setting", 0.4]],
    skills: [],
    seniority: "mid", roleFamily: "nursing", yearsMin: null,
    responsibilities: ["Five-patient med-surg assignment", "Charge coverage one week in six", "Epic documentation by end of shift"],
    candidates: [
      cand("fb-009", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Registered Nurse", "Telemetry Nurse"],
        points: [
          role("Charge Nurse, Medical-Surgical", "Duluth Harbor Clinic", "2022-02", null,
            "Charge on a 32-bed med-surg floor: assignments, bed huddles, and the fall-prevention bundle that halved our falls. Five-patient assignment the rest of the week.",
            ["patient care", "epic ehr", "charge nursing"], { metrics: ["32 beds", "falls halved"] }),
          role("Medical-Surgical Nurse", "Riverside Care Center", "2020-01", "2022-01",
            "Med-surg staff nurse on a 24-bed unit; precepted two nursing students through final practicum placements.",
            ["patient care", "wound care"]),
        ],
        expected: ["Current Minnesota RN license or compact equivalent", "2+ years of acute care nursing experience", "BLS and ACLS certifications", "Graduate of an accredited nursing program (BSN preferred)"],
        gaps: [],
        tags: ["missing-evidence", "phrase-requirement"],
        note: "Every must-have is true and shows somewhere; licence and clinical certs are in the resume text only, never in a point.",
        resumeText: "Registered Nurse. Bachelor of Science in Nursing, 2019. Minnesota RN license, active, expires March 2027. Certifications: Basic Life Support (BLS) and Advanced Cardiovascular Life Support (ACLS), current. Six years of medical-surgical nursing.",
      }),
      cand("fb-009", {
        persona: "new_grad", label: "plausible",
        laneTitles: ["Registered Nurse", "Graduate Nurse"],
        points: [
          role("Registered Nurse", "Le Sueur Family Clinic", "2025-08", null,
            "Clinic RN: rooming, immunizations, and telephone triage for four providers.",
            ["patient care", "immunization"]),
          cert("Minnesota RN License", "2028-06", "I hold an active Minnesota RN license.", "2025-08"),
          edu("Associate Degree in Nursing", "2025-05", "ADN from a state-accredited program; passed NCLEX-RN on first attempt"),
        ],
        expected: ["Current Minnesota RN license or compact equivalent", "Graduate of an accredited nursing program (BSN preferred)"],
        gaps: ["2+ years of acute care nursing experience", "BLS and ACLS certifications"],
        tags: ["missing-evidence"],
        note: "Licensed and graduated, but acute-care years and the clinical certs are the honest gaps - plausible, not strong.",
      }),
      cand("fb-009", {
        persona: "career_changer", label: "weak",
        laneTitles: ["Medical Assistant", "Clinical Assistant"],
        points: [
          role("Medical Assistant", "Aitkin Family Practice", "2022-03", null,
            "CMA rooming patients, drawing labs, and running the recall list for chronic-care follow-ups.",
            ["phlebotomy", "patient care"]),
        ],
        expected: [],
        gaps: ["Current Minnesota RN license or compact equivalent", "2+ years of acute care nursing experience", "BLS and ACLS certifications", "Graduate of an accredited nursing program (BSN preferred)"],
        tags: ["missing-evidence"],
        note: "CMA history without an RN licence or acute care.",
      }),
      cand("fb-009", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Elementary Teacher", "Reading Specialist"],
        points: [
          role("Reading Specialist", "Gilbert Elementary", "2021-08", null,
            "Run the reading-intervention block for grades 2 to 4; trained nine staff on the phonics curriculum.",
            ["lesson planning", "literacy intervention"]),
        ],
        expected: [],
        gaps: ["Current Minnesota RN license or compact equivalent", "2+ years of acute care nursing experience", "BLS and ACLS certifications", "Graduate of an accredited nursing program (BSN preferred)"],
        tags: ["missing-evidence"],
        note: "Education history, no clinical work.",
      }),
    ],
  }),

  // fb-010 — entry posting for the new-grad persona: clean strong, bootcamp career changer plausible, teacher weak.
  posting({
    id: "fb-010", title: "Software Engineer (New Grad, 2027 Start)", company: "Silverpine Labs", location: "Seattle, WA", remote: true,
    laneName: "New grad software engineering", tags: ["baseline", "phrase-requirement"],
    about: "Silverpine Labs builds scheduling software for municipal transit agencies. New grads join a five-person squad with a named mentor, real tickets in their first sprint, and a project rotation after a year.",
    doing: [
      "Ship features across the crew-rostering service with your mentor reviewing everything",
      "Learn our operational habits: dashboards, deploys, and the weekly outage review",
      "Rotate through support for one month to see how agencies actually use the product",
    ],
    aboutUs: "Silverpine Labs works with 14 transit agencies; engineering is 30 people and hires 6 to 8 new grads a year.",
    must: [
      ["Currently pursuing or completed a degree in Computer Science or a related field", 1],
      ["Proficiency in one of Python, Java, or Go", 0.9],
      ["Comfortable explaining technical decisions clearly", 0.6],
    ],
    nice: [["Prior internship experience", 0.4]],
    skills: [
      { name: "Python", level: "working", years: null, required: false },
      { name: "Java", level: "basic", years: null, required: false },
    ],
    seniority: "entry", roleFamily: "software engineering", yearsMin: null,
    responsibilities: ["Ship rostering features with a mentor", "Learn the operational habits", "One month of support rotation"],
    candidates: [
      cand("fb-010", {
        persona: "new_grad", label: "strong",
        laneTitles: ["Software Engineer", "New Grad Software Engineer", "Backend Engineer"],
        points: [
          role("Software Engineering Intern", "Birchline Metering", "2026-06", "2026-09",
            "Intern on the meter-ingest team: shipped the tariff-validation cron in Python, then documented the choice between two parser libraries in the team decision log.",
            ["python", "docker", "postgresql"]),
          project("Transit delay triage", "2026-01", "2026-05",
            "Senior capstone with a partner: an OTP-style delay triage service in Go for the campus shuttle data; presented the design and trade-offs at the department showcase.",
            ["go", "postgresql"]),
          edu("B.S. Computer Science", "2027-06", "graduating June 2027; teaching assistant for data structures"),
        ],
        expected: ["Currently pursuing or completed a degree in Computer Science or a related field", "Proficiency in one of Python, Java, or Go", "Comfortable explaining technical decisions clearly"],
        gaps: [],
        tags: ["baseline", "phrase-requirement"],
        note: "Degree in progress, real Python, and a decision log entry that shows the explaining phrase.",
      }),
      cand("fb-010", {
        persona: "career_changer", label: "plausible",
        laneTitles: ["Junior Web Developer", "Full Stack Engineer"],
        points: [
          project("Bond ledger", "2026-02", "2026-09",
            "Self-taught track: a Python ledger for municipal bond maturities with tests, chosen over spreadsheets after manually reconciling 80 issues a quarter.",
            ["python", "postgresql", "fastapi"]),
          project("Crew rota grid", "2025-11", "2026-03", "Rota planner for the volunteer patrol I coordinate; Java throughout, with the trade-offs written up in the repo's readme.", ["java", "docker"]),
        ],
        expected: ["Proficiency in one of Python, Java, or Go", "Comfortable explaining technical decisions clearly"],
        gaps: ["Currently pursuing or completed a degree in Computer Science or a related field"],
        tags: ["transferable-skills"],
        note: "Strong self-taught projects; the CS-degree must-have is honestly absent.",
      }),
      cand("fb-010", {
        persona: "non_tech", label: "weak",
        laneTitles: ["Instructional Designer", "Curriculum Developer"],
        points: [
          role("Curriculum Designer", "Practical Fork Academy", "2023-09", null,
            "Design workplace safety courses; wrote the Excel-based scorecard instructors use each term.",
            ["instructional design", "course authoring"]),
        ],
        expected: [],
        gaps: ["Currently pursuing or completed a degree in Computer Science or a related field", "Proficiency in one of Python, Java, or Go", "Comfortable explaining technical decisions clearly"],
        tags: ["baseline"],
        note: "Course design only; no programming evidence that meets the must-have.",
      }),
      cand("fb-010", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Licensed Practical Nurse", "Clinic Nurse"],
        points: [
          role("Licensed Practical Nurse", "Pinegrove Assisted Living", "2021-11", null,
            "LPN on the Long Term Care floor: medication passes, wound checks, and the falls log.",
            ["patient care", "wound care"]),
        ],
        expected: [],
        gaps: ["Currently pursuing or completed a degree in Computer Science or a related field", "Proficiency in one of Python, Java, or Go", "Comfortable explaining technical decisions clearly"],
        tags: ["baseline"],
        note: "Nursing support history; no software relevant evidence at all.",
      }),
    ],
  }),

  // fb-011 — contractor persona strong: short stints that add up; an Android engineer lands plausible on the cross-over.
  posting({
    id: "fb-011", title: "iOS Engineer", company: "Trailhead Coffee", location: "Austin, TX", remote: true,
    laneName: "Mobile engineering", tags: ["baseline", "transferable-skills"],
    about: "Trailhead Coffee's loyalty App is how 220 independent cafe chains run punch cards. This seat owns the iOS App end to end, working with one Android engineer and a design contractor.",
    doing: [
      "Own the iOS App: features, store releases every three weeks, and crash budgets",
      "Break the 90-screen App into modules as the team adds chains",
      "Review App Store guideline risk with the design contractor before each release",
    ],
    aboutUs: "Trailhead Coffee launched in 2022 and pass 1.4M orders a month through the loyalty App.",
    must: [
      ["3+ years building iOS Apps with Swift", 1],
      ["Experience shipping and maintaining App Store releases", 0.8],
      ["Comfortable breaking a large App into modules", 0.7],
    ],
    nice: [["Experience with SwiftUI", 0.4], ["Android (Kotlin) experience", 0.3]],
    skills: [{ name: "Swift", level: "advanced", years: 3, required: true }],
    seniority: "mid", roleFamily: "mobile engineering", yearsMin: 3,
    responsibilities: ["Own the iOS App end to end", "Module the 90-screen App", "Own crash budgets"],
    candidates: [
      cand("fb-011", {
        persona: "contractor", label: "strong",
        laneTitles: ["iOS Engineer", "Mobile Engineer", "Contract Mobile Developer"],
        points: [
          role("iOS Developer, Contract", "Osprey Outlet Malls", "2024-02", "2025-01",
            "Rebuilt the wayfinding App in SwiftUI and shipped 11 store releases, including the module split that cut build times 40 percent.",
            ["swift", "swiftui", "app store"], { metrics: ["11 releases", "40% build cut"] }),
          role("iOS Developer, Contract", "Cormorant Sailing", "2022-06", "2024-01",
            "Ship and maintain a sailing-log App through 16 App Store releases; own crash budgets under 0.3 percent.",
            ["swift", "uikit", "app store"], { metrics: ["16 releases", "0.3% crash"] }),
          role("Mobile Developer, Contract", "Foxharbor Ferry", "2025-02", null,
            "Ferry-ticketing App in Swift: the module carve-out for ticketing and payments, live in production.",
            ["swift", "swiftui"]),
        ],
        expected: ["3+ years building iOS Apps with Swift", "Experience shipping and maintaining App Store releases", "Comfortable breaking a large App into modules"],
        gaps: [],
        tags: ["baseline", "transferable-skills"],
        note: "Four short stints, nearly five union years of Swift, dozens of shipped releases: the contractor shape the label is built for.",
      }),
      cand("fb-011", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Android Engineer", "Senior Software Engineer"],
        points: [
          role("Senior Android Engineer", "Sliderock Media", "2020-04", null,
            "Kotlin on the streaming player team; shipped the iOS companion App in React Native through two App Store releases, maintained by me for a year while the team stayed Android.",
            ["kotlin", "react native", "app store"], { metrics: ["2 iOS releases"] }),
        ],
        expected: ["Experience shipping and maintaining App Store releases", "Comfortable breaking a large App into modules"],
        gaps: ["3+ years building iOS Apps with Swift"],
        tags: ["transferable-skills"],
        note: "Six years mobile, mostly Kotlin; the Swift years the must-have asks for are the honest gap.",
      }),
      cand("fb-011", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior iOS Developer", "Mobile Developer"],
        points: [
          project("Quiz bowl App", "2026-03", "2026-06", "Swift campus quiz App, 40 users in the test flight; unpublished App Store build as coursework only.", ["swift", "uikit"]),
          edu("B.S. Information Systems", "2026-12", "graduating December 2026; mobile-development elective track"),
        ],
        expected: [],
        gaps: ["3+ years building iOS Apps with Swift", "Experience shipping and maintaining App Store releases", "Comfortable breaking a large App into modules"],
        tags: ["baseline"],
        note: "One coursework App; never shipped a store release.",
      }),
      cand("fb-011", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Graphic Designer", "Brand Designer"],
        points: [
          role("Graphic Designer", "Juniper Print Collective", "2021-07", null,
            "Brand and packaging work for 30 small food businesses; the App mockups I draw are handed to developers.",
            ["figma", "branding", "packaging design"]),
        ],
        expected: [],
        gaps: ["3+ years building iOS Apps with Swift", "Experience shipping and maintaining App Store releases", "Comfortable breaking a large App into modules"],
        tags: ["baseline"],
        note: "Design contractor history; draws the screens, does not build them.",
      }),
    ],
  }),

  // fb-012 — lean must-haves, heavy nice-to-haves: coverage has to come from three musts, and the nice half-swing
  // decides neighbouring frontend candidates.
  posting({
    id: "fb-012", title: "Full Stack Engineer", company: "Copperline Health", location: "Minneapolis, MN", remote: true,
    laneName: "Software engineering", tags: ["baseline"],
    about: "Copperline Health's patient-portal team is four engineers. The seat is full stack: React screens, the Node.js API behind them, and the on-call coverage that keeps the portal honest at refill deadlines.",
    doing: [
      "Ship portal features through the full stack: React screens, Node.js endpoints, the PostgreSQL migrations",
      "Keep the refill-deadline traffic honest: own the on-call week every fifth week",
      "Work directly with the patient-experience researcher on every intake screen",
    ],
    aboutUs: "Copperline Health runs nine clinics; engineering is 12 people across two teams.",
    must: [
      ["3+ years shipping production web applications", 1],
      ["Working knowledge of React and Node.js", 0.9],
      ["Comfortable with relational data modelling and SQL", 0.8],
    ],
    nice: [
      ["TypeScript experience", 0.4],
      ["Experience with health data privacy (HIPAA) workflows", 0.4],
      ["Familiarity with CI/CD pipelines", 0.3],
      ["Experience mentoring or reviewing others' work", 0.3],
    ],
    skills: [
      { name: "React", level: "working", years: 3, required: true },
      { name: "Node.js", level: "working", years: 3, required: true },
      { name: "PostgreSQL", level: "working", years: null, required: false },
    ],
    seniority: "mid", roleFamily: "full stack engineering", yearsMin: 3,
    responsibilities: ["Ship through the full stack", "Own the on-call week", "Pair with the researcher"],
    candidates: [
      cand("fb-012", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Full Stack Engineer", "Software Engineer", "Senior Full Stack Engineer"],
        points: [
          role("Full Stack Engineer", "Windrose Billing", "2022-06", null,
            "Own the dispute dashboard end to end: React and TypeScript screens, Node.js API, and the PostgreSQL schema changes for refund deductions. Ship roughly twice a week; cover on-call six weeks a year.",
            ["react", "typescript", "node.js", "postgresql"], { metrics: ["ships 2x/week"] }),
          role("Web Developer", "Longfellow Printers", "2020-07", "2022-05",
            "Kept the e-commerce storefront alive: two React rebuilds, a Node migration, and four years of steady releases.",
            ["react", "node.js", "javascript", "postgresql"]),
        ],
        expected: ["3+ years shipping production web applications", "Working knowledge of React and Node.js", "Comfortable with relational data modelling and SQL"],
        gaps: [],
        tags: ["baseline"],
        note: "All three musts evidenced with real tenure; the nice-to-have half (privacy, mentoring) leans negative on honest, small-scale work.",
      }),
      cand("fb-012", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Frontend Engineer", "Contract Web Developer"],
        points: [
          role("Frontend Engineer, Contract", "Sparrow Cafes", "2024-08", null,
            "Contract builds for the loyalty screens in React and TypeScript; own the store release train and the small Node.js endpoints behind the receipts.",
            ["react", "typescript", "node.js"]),
          role("Web Developer, Contract", "Ridgeline Cabins", "2023-01", "2024-07",
            "Booking funnel work in React; JavaScript to TypeScript migration across the checkout.",
            ["react", "typescript", "javascript"]),
        ],
        expected: ["3+ years shipping production web applications", "Working knowledge of React and Node.js"],
        gaps: ["Comfortable with relational data modelling and SQL"],
        tags: ["baseline", "transferable-skills"],
        note: "Nearly four contract years shipping web apps with React; SQL data modelling is the one honest gap.",
      }),
      cand("fb-012", {
        persona: "career_changer", label: "weak",
        laneTitles: ["Junior Developer", "Web Developer"],
        points: [
          project("Clinic shift board", "2026-04", "2026-10", "Volunteer-built shift board for a free clinic: React front, Express back, one Postgres table. In use by six nurses.", ["react", "node.js", "express", "postgresql"]),
          edu("Certificate, Web Development", "2026-04", "16-week evening bootcamp"),
        ],
        expected: ["Working knowledge of React and Node.js"],
        gaps: ["3+ years shipping production web applications", "Comfortable with relational data modelling and SQL"],
        tags: ["baseline"],
        note: "One volunteer project; no production tenure, but the React and Node knowledge itself is real.",
      }),
      cand("fb-012", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Practice Manager", "Medical Office Manager"],
        points: [
          role("Practice Manager", "Two Rivers Pediatrics", "2021-09", null,
            "Run a five-provider pediatric clinic: schedules, insurance follow-ups, and the recall queue.",
            ["operations", "scheduling"]),
        ],
        expected: [],
        gaps: ["3+ years shipping production web applications", "Working knowledge of React and Node.js", "Comfortable with relational data modelling and SQL"],
        tags: ["baseline"],
        note: "Clinic operations only.",
      }),
    ],
  }),

  // fb-013 — phrase-heavy platform posting: on-call phrasing and outage narration the word path has to survive.
  posting({
    id: "fb-013", title: "Platform Engineer", company: "Whistling Pine", location: "Salt Lake City, UT", remote: true,
    laneName: "Platform engineering", tags: ["phrase-requirement"],
    about: "Whistling Pine runs the developer platform for a fleet of trading tools: the pipelines, the clusters, and the golden paths nine teams build on. This seat keeps those paths paved and the pager data clean.",
    doing: [
      "Own the deployment platform: the build pipelines, the clusters, and the golden paths nine product teams use",
      "You have woken up for on-call pages and made the system better afterwards; keep it that way",
      "Comfortable narrating outages and writing postmortems that end in a fix, not a shrug",
    ],
    aboutUs: "Whistling Pine's platform serves nine internal teams; the infrastructure group is five engineers in two sites.",
    must: [
      ["6+ years in infrastructure engineering", 1],
      ["You have woken up for on-call pages and made the system better afterwards", 0.8],
      ["Comfortable narrating outages and writing postmortems", 0.7],
      ["Deep experience with CI/CD pipelines and GitHub Actions", 0.8],
    ],
    nice: [["Experience with Go tooling", 0.4]],
    skills: [
      { name: "Kubernetes", level: "advanced", years: null, required: true },
      { name: "Terraform", level: "working", years: null, required: false },
      { name: "GitHub Actions", level: "working", years: null, required: true },
    ],
    seniority: "senior", roleFamily: "infrastructure engineering", yearsMin: 6,
    responsibilities: ["Own the deployment platform", "Keep the pager data clean", "Drive postmortems to fixes"],
    candidates: [
      cand("fb-013", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Platform Engineer", "Site Reliability Engineer", "DevOps Engineer"],
        points: [
          role("Platform Engineer", "Gravier Cloud", "2019-06", null,
            "Own the internal developer platform for 11 teams: 300+ pipelines on GitHub Actions, cluster upgrades we never miss, and the postmortem reviews I narrate after every customer-visible outage. Pager rotation I have answered for six years.",
            ["kubernetes", "terraform", "github actions", "go"], { metrics: ["300+ pipelines", "11 teams"] }),
          role("DevOps Engineer", "Marlinspike Hosting", "2016-08", "2019-05",
            "Built the CI/CD estate and the first real on-call rotation; cut deploy times 70 percent.",
            ["github actions", "terraform", "bash"]),
        ],
        expected: ["6+ years in infrastructure engineering", "You have woken up for on-call pages and made the system better afterwards", "Comfortable narrating outages and writing postmortems", "Deep experience with CI/CD pipelines and GitHub Actions"],
        gaps: [],
        tags: ["phrase-requirement"],
        note: "Every must-have, including both on-call phrases, evidenced nearly verbatim with dates and numbers.",
      }),
      cand("fb-013", {
        persona: "contractor", label: "plausible",
        laneTitles: ["DevOps Engineer", "Contract Platform Engineer"],
        points: [
          role("DevOps Engineer, Contract", "Harkaway Games", "2023-08", null,
            "Contract platform work: moved tens of pipelines to GitHub Actions, kept the clusters patched, and took the launch-week pager when the queue tripler shipped.",
            ["kubernetes", "github actions", "terraform"]),
          role("DevOps Engineer, Contract", "Cassegrain Optics", "2022-04", "2023-07",
            "CI/CD contractor: pipeline rewrite, artifact cleanup, and the on-call handover doc.",
            ["github actions", "terraform"]),
        ],
        expected: ["You have woken up for on-call pages and made the system better afterwards", "Comfortable narrating outages and writing postmortems", "Deep experience with CI/CD pipelines and GitHub Actions"],
        gaps: ["6+ years in infrastructure engineering"],
        tags: ["phrase-requirement"],
        note: "Phrase musts evidenced through real contract platform work; tenure is short of six years.",
      }),
      cand("fb-013", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Associate Cloud Engineer", "IT Support Associate"],
        points: [
          project("Homelab kubernetes cluster", "2025-09", null, "Three-node homelab on Raspberry Pis running self-hosted services; GitHub Actions deploys for my personal projects.", ["kubernetes", "github actions"]),
          edu("B.S. Information Technology", "2026-05", "systems administration track; help-desk job on campus"),
        ],
        expected: [],
        gaps: ["6+ years in infrastructure engineering", "You have woken up for on-call pages and made the system better afterwards", "Comfortable narrating outages and writing postmortems", "Deep experience with CI/CD pipelines and GitHub Actions"],
        tags: ["phrase-requirement"],
        note: "Homelab identity; no production tenure, pager, or outage record.",
      }),
      cand("fb-013", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Legal Biller", "Billing Coordinator"],
        points: [
          role("Billing Coordinator", "Passe & Doyle", "2020-06", null,
            "Run client billing for a litigation practice: 400 monthly invoices and the trust-ledger reconciliation.",
            ["legal billing", "reconciliation"]),
        ],
        expected: [],
        gaps: ["6+ years in infrastructure engineering", "You have woken up for on-call pages and made the system better afterwards", "Comfortable narrating outages and writing postmortems", "Deep experience with CI/CD pipelines and GitHub Actions"],
        tags: ["phrase-requirement"],
        note: "Billing history only.",
      }),
    ],
  }),

  // fb-014 — ML engineer: the production phrase, the Python stack, messy data.
  posting({
    id: "fb-014", title: "Machine Learning Engineer", company: "Cartogram Analytics", location: "Seattle, WA", remote: true,
    laneName: "Machine learning engineering", tags: ["phrase-requirement"],
    about: "Cartogram Analytics scores every listing on the two marketplaces we serve with pricing-elasticity and ranking models. This seat owns the serving path: taking what research proves and running it in batch and online under real load.",
    doing: [
      "Hands-on experience bringing models to production is the job: torch training jobs, batch scoring, and the online paths under load",
      "Own the feature and training pipelines against large, messy datasets with real deadline pressure",
      "Partner with two research scientists to translate their papers into serving code",
    ],
    aboutUs: "Cartogram serves two marketplaces with 40M monthly listings scored in batch and online.",
    must: [
      ["4+ years applying machine learning in production", 1],
      ["Hands-on experience bringing models to production", 0.9],
      ["Expert-level Python", 0.8],
      ["Comfortable working with large, messy datasets", 0.7],
    ],
    nice: [["Experience with Ray or Kubeflow", 0.4]],
    skills: [
      { name: "Python", level: "advanced", years: 4, required: true },
      { name: "PyTorch", level: "advanced", years: 3, required: true },
    ],
    seniority: "senior", roleFamily: "machine learning engineering", yearsMin: 4,
    responsibilities: ["Own the model serving path", "Own feature and training pipelines", "Translate research to serving code"],
    candidates: [
      cand("fb-014", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Machine Learning Engineer", "Senior Machine Learning Engineer"],
        points: [
          role("Machine Learning Engineer", "Cormorant Ads", "2021-05", null,
            "Take research models to production end to end: PyTorch training jobs on 4 years of bid logs, batch scoring for 40M rows a day, and the online ranking path behind 11 percent CPM lift. Large messy datasets are the daily work.",
            ["python", "pytorch", "spark", "airflow"], { metrics: ["40M rows/day", "11% lift"] }),
          role("Data Engineer", "Marten Analytics", "2018-09", "2021-04",
            "Data pipelines for the analytics lake; Python everywhere, and my introduction to unreliable upstreams.",
            ["python", "sql", "airflow"]),
        ],
        expected: ["4+ years applying machine learning in production", "Hands-on experience bringing models to production", "Expert-level Python", "Comfortable working with large, messy datasets"],
        gaps: [],
        tags: ["phrase-requirement"],
        note: "The production phrase, the Python stack, and the messy-data phrase all carried by dated evidence.",
      }),
      cand("fb-014", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Data Scientist", "Senior Data Scientist"],
        points: [
          role("Data Scientist", "Windburn Retail", "2022-01", null,
            "Own demand models for 3,000 stores: pandas and scikit-learn notebooks, advisory scorecards for merchandisers, and SQL deep in the warehouse.",
            ["python", "pandas", "scikit-learn", "sql"], { metrics: ["3,000 stores"] }),
          role("Junior Data Scientist", "Gravier Labs", "2019-08", "2021-12", "Research support: prototype models in notebooks, weekly readouts with analysts.", ["python", "statistics"]),
        ],
        expected: ["4+ years applying machine learning in production", "Expert-level Python", "Comfortable working with large, messy datasets"],
        gaps: ["Hands-on experience bringing models to production"],
        tags: ["phrase-requirement", "transferable-skills"],
        note: "Six DS years with real modelling; the serving path the phrase asks for is the honest gap.",
      }),
      cand("fb-014", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Data Scientist", "Research Assistant"],
        points: [
          project("Kaggle weather normals", "2026-02", "2026-08", "Kaggle notebook: gradient-boosted normals on public weather data; 240th on a leaderboard I now know was tiny.", ["python", "pandas", "scikit-learn"]),
          edu("M.S. Statistics", "2026-12", "graduating December 2026; thesis on point-process intensity estimation"),
        ],
        expected: ["Expert-level Python"],
        gaps: ["4+ years applying machine learning in production", "Hands-on experience bringing models to production", "Comfortable working with large, messy datasets"],
        tags: ["phrase-requirement"],
        note: "Coursework and a Kaggle notebook; no production path anywhere.",
      }),
      cand("fb-014", {
        persona: "senior_ic", label: "irrelevant",
        laneTitles: ["Enterprise Account Executive", "Account Executive"],
        points: [
          role("Enterprise Account Executive", "Braxton Analytics", "2020-03", null,
            "Carry a 2M dollar enterprise quota selling analytics tooling; two straight years at 115 percent. Pipeline in Salesforce, forecasts by Thursday close.",
            ["salesforce", "enterprise sales"], { metrics: ["2M quota", "115%"] }),
        ],
        expected: [],
        gaps: ["4+ years applying machine learning in production", "Hands-on experience bringing models to production", "Expert-level Python", "Comfortable working with large, messy datasets"],
        tags: ["phrase-requirement"],
        note: "Sales history; shares employer vocabulary with the market, not the work.",
      }),
    ],
  }),

  // fb-015 — product design: portfolio phrase and research phrase against a visual-design transferable story.
  posting({
    id: "fb-015", title: "Product Designer, Design Systems", company: "Fernbrook Goods", location: "Portland, OR", remote: true,
    laneName: "Product design", tags: ["phrase-requirement", "transferable-skills"],
    about: "Fernbrook Goods' design systems seat brings the same visual language to their marketplace and warehouse apps. This seat owns the component library and the systems documentation six product squads build on.",
    doing: [
      "Own the shared component library: tokens, patterns, and the reference documentation",
      "Keep the library honest against each squad's needs and the accessibility bar",
      "Run lightweight usability sessions on the patterns before they harden",
    ],
    aboutUs: "Fernbrook Goods runs a home-furnishings marketplace; design is four people.",
    must: [
      ["5+ years designing software products", 1],
      ["Mastery of Figma and modern design tooling", 0.8],
      ["A portfolio showing shipped end-to-end product work", 0.8],
      ["Comfortable running usability research sessions", 0.7],
    ],
    nice: [["Motion design skills", 0.3]],
    skills: [{ name: "Figma", level: "advanced", years: 4, required: true }],
    seniority: "senior", roleFamily: "product design", yearsMin: 5,
    responsibilities: ["Own the component library", "Hold the accessibility bar", "Run pattern research sessions"],
    candidates: [
      cand("fb-015", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Product Designer", "Senior Product Designer"],
        points: [
          role("Product Designer", "Arlington Home", "2020-03", null,
            "Own checkout and returns for the marketplace: build every flow in Figma, run moderated usability sessions before each release, and maintain the systems component library six squads pull from. The shipped portfolio covers onboarding to post-purchase.",
            ["figma", "design systems", "usability testing", "accessibility"], { metrics: ["6 squads"] }),
          role("UX Designer", "Tidewater Booking", "2018-02", "2020-02",
            "Booking-flow redesigns; my first design-system contribution landed there.",
            ["figma", "ux research"]),
        ],
        expected: ["5+ years designing software products", "Mastery of Figma and modern design tooling", "A portfolio showing shipped end-to-end product work", "Comfortable running usability research sessions"],
        gaps: [],
        tags: ["phrase-requirement"],
        note: "Every phrase evidenced: Figma, shipped portfolio, and real research sessions.",
      }),
      cand("fb-015", {
        persona: "career_changer", label: "plausible",
        laneTitles: ["Visual Designer", "Brand Designer", "Product Designer"],
        points: [
          role("Visual Designer", "Cardinal Print Works", "2019-01", null,
            "Brand and packaging for a card designer; moved into product work two years ago on the buyer-side redesign in Figma, including the shared pattern sheet the teams now reuse.",
            ["figma", "branding", "design systems"]),
        ],
        expected: ["5+ years designing software products", "Mastery of Figma and modern design tooling", "A portfolio showing shipped end-to-end product work"],
        gaps: ["Comfortable running usability research sessions"],
        tags: ["transferable-skills"],
        note: "Seven designer years with a systems turn; usability research is the honest gap.",
      }),
      cand("fb-015", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Product Designer", "UI Designer"],
        points: [
          project("Senior capstone redesign", "2026-01", "2026-05", "Capstone: redesigned the campus surplus portal end to end in Figma with aprototype and a small usability session with five classmates.", ["figma"],
            { metrics: ["5 participants"] }),
          edu("B.F.A. Graphic Design", "2026-05", "digital product elective track"),
        ],
        expected: [],
        gaps: ["5+ years designing software products", "Mastery of Figma and modern design tooling", "A portfolio showing shipped end-to-end product work", "Comfortable running usability research sessions"],
        tags: ["baseline"],
        note: "One capstone project against five years of software product design.",
      }),
      cand("fb-015", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Warehouse Lead", "Shift Supervisor"],
        points: [
          role("Shift Supervisor", "Bluebird Fulfillment", "2021-04", null,
            "Run the evening pick-pack shift of 25; reduced mis-labels set down 40 percent with a new scan checkpoint.",
            ["warehouse operations", "team leadership"]),
        ],
        expected: [],
        gaps: ["5+ years designing software products", "Mastery of Figma and modern design tooling", "A portfolio showing shipped end-to-end product work", "Comfortable running usability research sessions"],
        tags: ["baseline"],
        note: "Warehouse operations; unrelated to design.",
      }),
    ],
  }),

  // fb-016 — enterprise AE: quota years and buyer-level phrasing; SDR weak; engineer irrelevant.
  posting({
    id: "fb-016", title: "Enterprise Account Executive", company: "Larchmont Data", location: "Dallas, TX", remote: true,
    laneName: "Enterprise sales", tags: ["baseline", "phrase-requirement"],
    about: "Larchmont Data sells a data-catalog platform into regulated industries. The enterprise seat owns a named account list of 40 prospects across the southcentral territory, with dedicated SDR support.",
    doing: [
      "Carry a 2M dollar new-business quota for the southcentral enterprise territory",
      "Build multi-thread relationships with VP and C-level buyers, from cold start to contract",
      "Comfortable building relationships with VP-level economic buyers is the daily job: runs, champions, and close plans",
    ],
    aboutUs: "Larchmont Data has 180 enterprise customers in insurance and healthcare; sales is 14 people.",
    must: [
      ["7+ years of B2B SaaS sales experience", 1],
      ["Experience carrying and consistently hitting an enterprise quota", 0.9],
      ["Comfortable building relationships with VP and C-level buyers", 0.8],
      ["Excellent written and verbal communication", 0.7],
    ],
    nice: [["Experience with Salesforce CRM", 0.4], ["Experience with a MEDDICC-style process", 0.3]],
    skills: [
      { name: "Salesforce", level: "working", years: null, required: false },
      { name: "enterprise sales", level: "working", years: 7, required: true },
    ],
    seniority: "senior", roleFamily: "sales", yearsMin: 7,
    responsibilities: ["Carry the 2M territory number", "Multi-thread VP and C-level buyers", "Run the close plans"],
    candidates: [
      cand("fb-016", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Enterprise Account Executive", "Account Executive"],
        points: [
          role("Enterprise Account Executive", "Slate Industrial Software", "2018-04", null,
            "8 years carrying enterprise quotas in B2B SaaS: 2.4M territory at 118 percent the last two years. My buyers are VPs and CIOs of plant groups; every close plan is written, and I live in Salesforce.",
            ["salesforce", "enterprise sales", "negotiation"], { metrics: ["2.4M quota", "118%"] }),
          role("Account Executive", "Meridian Ticketing", "2015-01", "2018-03",
            "Mid-market closing; my first full-cycle ownership.",
            ["sales"]),
        ],
        expected: ["7+ years of B2B SaaS sales experience", "Experience carrying and consistently hitting an enterprise quota", "Comfortable building relationships with VP and C-level buyers", "Excellent written and verbal communication"],
        gaps: [],
        tags: ["baseline", "phrase-requirement"],
        note: "Tenure, attainment, buyer level, and communication all explicit.",
      }),
      cand("fb-016", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Account Executive", "Territory Sales Manager"],
        points: [
          role("Account Executive", "Foxglove Packaging", "2024-06", null,
            "Mid-market closing for a packaging vendor: 600k against a 500k target, deals landing at director level, demo to close end to end.",
            ["sales", "negotiation"], { metrics: ["600k vs 500k target"] }),
          role("Sales Representative", "Antler Office Supply", "2022-09", "2024-05",
            "Business-to-business accounts; 101 and 108 percent in my two full years.",
            ["sales"]),
        ],
        expected: ["Experience carrying and consistently hitting an enterprise quota", "Comfortable building relationships with VP and C-level buyers", "Excellent written and verbal communication"],
        gaps: ["7+ years of B2B SaaS sales experience"],
        tags: ["transferable-skills"],
        note: "Closing record outside SaaS and under the 7-year bar; buyer level and communication are there.",
      }),
      cand("fb-016", {
        persona: "senior_ic", label: "weak",
        laneTitles: ["Sales Development Representative", "Account Development Representative"],
        points: [
          role("Sales Development Representative", "Pinebrook Software", "2024-05", null,
            "2.5 years of SDR work: 140 qualified meetings booked a year against target, excellent written outreach that got replies.",
            ["outbound prospecting", "salesforce"]),
        ],
        expected: ["Excellent written and verbal communication"],
        gaps: ["7+ years of B2B SaaS sales experience", "Experience carrying and consistently hitting an enterprise quota", "Comfortable building relationships with VP and C-level buyers"],
        tags: ["baseline"],
        note: "Solid SDR record; closing years and buyer level are what it lacks - weak by the musts, not by the persona.",
      }),
      cand("fb-016", {
        persona: "senior_ic", label: "irrelevant",
        laneTitles: ["Senior Backend Engineer", "Staff Engineer"],
        points: [
          role("Staff Engineer", "Quarry Systems", "2020-11", null,
            "Own the billing platform in Go; write the RFCs and review the schemas behind three product launches a year.",
            ["go", "postgresql", "kafka"]),
        ],
        expected: [],
        gaps: ["7+ years of B2B SaaS sales experience", "Experience carrying and consistently hitting an enterprise quota", "Comfortable building relationships with VP and C-level buyers", "Excellent written and verbal communication"],
        tags: ["baseline"],
        note: "Engineering leadership only.",
      }),
    ],
  }),

  // fb-017 — product marketing: positioning phrase, developer-facing products, writing phrases.
  posting({
    id: "fb-017", title: "Product Marketing Manager", company: "Woodnote Instruments", location: "Atlanta, GA", remote: false,
    laneName: "Marketing", tags: ["phrase-requirement", "transferable-skills"],
    about: "Woodnote Instruments' platform team ships the developer-facing observability product. This seat owns its positioning and message: what we say to engineers who buy it and the executives who fund it.",
    doing: [
      "Position and message the observability product line for developer-facing audiences",
      "Comfortable writing for engineers and executives alike: docs pages, launch notes, and the board slide",
      "Run the competitive landscape refresh each quarter with the sales team",
    ],
    aboutUs: "Woodnote Instruments sells monitoring to development teams of 10 to 2,000 engineers.",
    must: [
      ["4+ years in product marketing for technical products", 1],
      ["Experience positioning and messaging developer-facing products", 0.9],
      ["Comfortable writing for engineers and executives alike", 0.7],
      ["Experience running competitive analyses and win-loss reviews", 0.6],
    ],
    nice: [["Experience with aPLG motion", 0.3]],
    skills: [
      { name: "google analytics", level: "working", years: null, required: false },
      { name: "looming", level: "basic", years: null, required: false },
    ],
    seniority: "mid", roleFamily: "product marketing", yearsMin: 4,
    responsibilities: ["Own product-line messaging", "Write for engineers and executives", "Run win-loss reviews"],
    candidates: [
      cand("fb-017", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Product Marketing Manager", "Senior Product Marketing Manager"],
        points: [
          role("Product Marketing Manager", "Signalpeel Software", "2022-02", null,
            "Own messaging for two developer-facing products: the positioning refresh that moved docs-page conversions 22 percent, launch notes engineers actually read, and the quarterly win-loss written up for the CEO.",
            ["competitive analysis", "content strategy"], { metrics: ["22% conversion"] }),
          role("Product Marketing Associate", "Marigold CRM", "2020-06", "2022-01",
            "Product marketing support on integrations; my first developer-facing launches.",
            ["content strategy"]),
        ],
        expected: ["4+ years in product marketing for technical products", "Experience positioning and messaging developer-facing products", "Comfortable writing for engineers and executives alike", "Experience running competitive analyses and win-loss reviews"],
        gaps: [],
        tags: ["phrase-requirement"],
        note: "All four musts evidenced with dates and a number.",
      }),
      cand("fb-017", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Demand Generation Manager", "Growth Marketing Manager"],
        points: [
          role("Demand Generation Manager", "Hexbolt Dev Tools", "2021-07", null,
            "Run paid and lifecycle for a developer tools brand: 3.4M annual traffic, the blog and docs content engine, and campaign copy that developers reply to.",
            ["content strategy", "paid acquisition"], { metrics: ["3.4M visits/yr"] }),
        ],
        expected: ["4+ years in product marketing for technical products", "Comfortable writing for engineers and executives alike"],
        gaps: ["Experience positioning and messaging developer-facing products", "Experience running competitive analyses and win-loss reviews"],
        tags: ["transferable-skills"],
        note: "Adjacent demand-gen: technical writing is real, positioning ownership and win-loss are not.",
      }),
      cand("fb-017", {
        persona: "career_changer", label: "weak",
        laneTitles: ["Content Writer", "Copywriter"],
        points: [
          role("Content Writer", "Tickerly Finance Blog", "2023-05", null,
            "Write two explainers a week for a retail-investor audience; 40k subscribers and my clear style guide.",
            ["copywriting"]),
        ],
        expected: [],
        gaps: ["4+ years in product marketing for technical products", "Experience positioning and messaging developer-facing products", "Comfortable writing for engineers and executives alike", "Experience running competitive analyses and win-loss reviews"],
        tags: ["baseline"],
        note: "Freelance writing; no product or competitive work.",
      }),
      cand("fb-017", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Registered Nurse", "Case Manager Nurse"],
        points: [
          role("Case Manager Nurse", " Prairieview Health System", "2020-08", null,
            "Coordinate discharge planning across four floors; cut average length of admission set days by 0.9.",
            ["patient care", "case management"]),
        ],
        expected: [],
        gaps: ["4+ years in product marketing for technical products", "Experience positioning and messaging developer-facing products", "Comfortable writing for engineers and executives alike", "Experience running competitive analyses and win-loss reviews"],
        tags: ["baseline"],
        note: "Clinical work only.",
      }),
    ],
  }),

  // fb-018 — FP&A: modelling phrase and presenting phrase; accountant transferable; retail weak; SWE irrelevant.
  posting({
    id: "fb-018", title: "Financial Analyst", company: "Brightmost Foods", location: "Chicago, IL", remote: false,
    laneName: "Finance", tags: ["baseline", "phrase-requirement"],
    about: "Brightmost Foods' finance team closes the books for seven manufacturing sites. This seat owns the monthly reporting pack and the capital models behind two plant expansions.",
    doing: [
      "Own the monthly reporting pack for seven sites: variance bridges, volume mix, and the story on one page",
      "Advanced Excel modeling skills are used daily: driver-based capital models and scenario cases",
      "Comfortable presenting financial results to leadership in the monthly business review",
    ],
    aboutUs: "Brightmost Foods is a family-owned food manufacturer; finance is six people, headquartered in Chicago.",
    must: [
      ["3+ years in FP&A, accounting, or corporate finance", 1],
      ["Advanced Excel modeling skills", 0.8],
      ["Comfortable presenting financial results to leadership", 0.7],
    ],
    nice: [["CFA progress or certification", 0.4], ["ERP experience (SAP or WorkDay)", 0.4]],
    skills: [],
    seniority: "mid", roleFamily: "finance", yearsMin: 3,
    responsibilities: ["Own the monthly reporting pack", "Model the capital cases", "Present at the monthly review"],
    candidates: [
      cand("fb-018", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Financial Analyst", "Senior Financial Analyst"],
        points: [
          role("Senior Financial Analyst", "Harvestline Foods", "2022-08", null,
            "Own the plant-level reporting pack: driver-based Excel models for the expansion cases, variance bridges presented at the monthly business review, currently a CFA level II candidate.",
            ["financial modeling", "variance analysis"], { metrics: ["7 sites"] }),
          role("Staff Accountant", "Ridgeway Provision Co.", "2020-01", "2022-07",
            "Monthly close, reconciliations, and the fixed-asset ledger; my first exposure to plant-level numbers.",
            ["accounting", "gl close"]),
        ],
        expected: ["3+ years in FP&A, accounting, or corporate finance", "Advanced Excel modeling skills", "Comfortable presenting financial results to leadership"],
        gaps: [],
        tags: ["baseline"],
        note: "All musts evidenced; CFA candidate status covers the certification nice-to-have.",
      }),
      cand("fb-018", {
        persona: "career_changer", label: "plausible",
        laneTitles: ["Accountant", "Senior Accountant"],
        points: [
          role("Senior Accountant", "Millhaven Paper", "2021-06", null,
            "Run the corporate close and the audit binder; built the capex tracking workbook the plant managers now update themselves.",
            ["accounting", "gl close", "audit support"]),
        ],
        expected: ["3+ years in FP&A, accounting, or corporate finance", "Comfortable presenting financial results to leadership"],
        gaps: ["Advanced Excel modeling skills"],
        tags: ["transferable-skills"],
        note: "Five accounting years; modelling is workbook-level, a real gap against a modelling-heavy seat.",
      }),
      cand("fb-018", {
        persona: "non_tech", label: "weak",
        laneTitles: ["Retail Buyer", "Assistant Buyer"],
        points: [
          role("Assistant Buyer", "Fairfount Home", "2023-05", null,
            "Assistant buyer for seasonal tabletop: purchase orders, markdown plans, and the sales-versus-plan review each month in Excel.",
            ["merchandising", "excel"]),
        ],
        expected: [],
        gaps: ["3+ years in FP&A, accounting, or corporate finance", "Advanced Excel modeling skills", "Comfortable presenting financial results to leadership"],
        tags: ["baseline"],
        note: "Retail buying; commercial but not corporate finance.",
      }),
      cand("fb-018", {
        persona: "new_grad", label: "irrelevant",
        laneTitles: ["Software Engineer", "Data Engineer"],
        points: [
          role("Data Engineer", "Fenno Analytics", "2025-08", null,
            "First-year data engineer: dbt models and the warehouse tests behind the revenue dashboard.",
            ["sql", "dbt", "snowflake"]),
          edu("B.S. Statistics", "2025-05", "data science concentration"),
        ],
        expected: [],
        gaps: ["3+ years in FP&A, accounting, or corporate finance", "Advanced Excel modeling skills", "Comfortable presenting financial results to leadership"],
        tags: ["baseline"],
        note: "Adjacent quant tools, none of the finance evidence.",
      }),
    ],
  }),

  // fb-019 — missing-evidence inside a tech posting: the strong candidate runs Kubernetes every day but calls it
  // what operators call it in the resume era: k8s, EKS, "container platform". The scorer has to bridge the alias.
  posting({
    id: "fb-019", title: "Backend Engineer", company: "Ridgeway Freight", location: "Columbus, OH", remote: false,
    laneName: "Backend engineering", tags: ["missing-evidence", "phrase-requirement"],
    about: "Ridgeway Freight's rate-shopping service quotes 30k shipments a day. This seat owns the quoting core and the platform it runs on; hybrid from the Columbus office two days a week.",
    doing: [
      "Own the quoting core: Python services, the routing heuristics, and the SLA behind 30k quotes a day",
      "Run the container platform our services ship to; you will carry the pager three weeks a quarter",
      "Event-driven architecture experience preferred for the telemetry split we are designing",
    ],
    aboutUs: "Ridgeway Freight runs 1,100 trucks across the Midwest; engineering is 16 people in one building.",
    must: [
      ["4+ years of backend engineering with Python or Go", 1],
      ["Experience with Kubernetes", 0.9],
      ["Comfortable operating a service with an on-call rotation", 0.8],
    ],
    nice: [["Event-driven architecture experience", 0.5]],
    skills: [
      { name: "Python", level: "advanced", years: 4, required: true },
      { name: "Kubernetes", level: "working", years: 2, required: true },
    ],
    seniority: "mid", roleFamily: "backend engineering", yearsMin: 4,
    responsibilities: ["Own the quoting core", "Run the container platform", "Carry the pager three weeks a quarter"],
    candidates: [
      cand("fb-019", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Backend Engineer", "Senior Software Engineer"],
        points: [
          role("Senior Backend Engineer", "Dockyard Supply", "2021-09", null,
            "Own the pricing services in Python; moved them onto EKS during the migration and still run the k8s namespace policies. Pager three weeks a quarter; queue-based event flows for the repricing stream.",
            ["python", "kubernetes", "eks", "postgresql"], { metrics: ["30k quotes/day", "12 pager weeks/yr"] }),
          role("Backend Engineer", "Harborline Permits", "2019-05", "2021-08",
            "Python API services; owned my first pager rotation here.",
            ["python", "docker"]),
        ],
        expected: ["4+ years of backend engineering with Python or Go", "Experience with Kubernetes", "Comfortable operating a service with an on-call rotation"],
        gaps: [],
        tags: ["missing-evidence", "phrase-requirement"],
        note: "Kubernetes is evidenced as EKS and k8s work, never by its full name in a point; the alias has to bridge or the must-have caps the score.",
      }),
      cand("fb-019", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Backend Engineer", "Contract Backend Engineer"],
        points: [
          role("Backend Engineer, Contract", "Palletway Tools", "2024-06", null,
            "Contract backend work in Python on the container platform at Farrier Systems; onboard rotation shift coverage during my two launches.",
            ["python", "docker", "kubernetes"]),
          role("Backend Engineer, Contract", "Keystone Permits", "2023-09", "2024-05",
            "API services in Python; took the pager for my own services during the two-week cutover.",
            ["python", "postgresql"]),
        ],
        expected: ["Experience with Kubernetes", "Comfortable operating a service with an on-call rotation"],
        gaps: ["4+ years of backend engineering with Python or Go"],
        tags: ["missing-evidence"],
        note: "Kubernetes by container-platform wording again; Python contract years sum to about 3.3, clearly under the 4+ of the first must-have.",
      }),
      cand("fb-019", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Backend Developer", "Software Engineer"],
        points: [
          project("Rate comparison service", "2026-04", "2026-09", "Side project in Python comparing parcel rates across four APIs; Docker deployment to a small VPS, no pager anywhere.", ["python", "docker"]),
          edu("B.A. Economics", "2026-05", "self-taught programming track alongside the major"),
        ],
        expected: [],
        gaps: ["4+ years of backend engineering with Python or Go", "Experience with Kubernetes", "Comfortable operating a service with an on-call rotation"],
        tags: ["missing-evidence"],
        note: "Side project only; no production operations.",
      }),
      cand("fb-019", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Dispatcher", "Logistics Coordinator"],
        points: [
          role("Freight Dispatcher", "Columbus Cartage", "2022-01", null,
            "Dispatch 60 drivers a day across the tri-state: loads, detention, and the customer call queue.",
            ["dispatch", "routing"]),
        ],
        expected: [],
        gaps: ["4+ years of backend engineering with Python or Go", "Experience with Kubernetes", "Comfortable operating a service with an on-call rotation"],
        tags: ["missing-evidence"],
        note: "Dispatching is the industry, not the engineering; shares vocabulary with the posting and none of the evidence.",
      }),
    ],
  }),

  // fb-020 — quality-cap posting: a 150-character posting. The cap the scorer applies is by design; this class records
  // what that does to honest labels so it is never confused with an evidence miss.
  posting({
    id: "fb-020", title: "Data Engineer", company: "Sunfield Drones", location: "Remote", remote: true,
    laneName: "Data engineering", tags: ["quality-cap"],
    must: [
      ["2+ years of SQL data engineering experience", 1],
      ["Experience with an ELT tool (dbt or similar)", 0.9],
    ],
    nice: [],
    skills: [
      { name: "SQL", level: "advanced", years: 2, required: true },
      { name: "dbt", level: "working", years: 1, required: false },
    ],
    seniority: "mid", roleFamily: "data engineering", yearsMin: 2,
    responsibilities: ["Own the telemetry warehouse"],
    bareDescription: "Data Engineer, Sunfield Drones. Own our flight telemetry warehouse. Remote. Reply with your resume.",
    candidates: [
      cand("fb-020", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Data Engineer", "Analytics Engineer"],
        points: [
          role("Analytics Engineer", "Cormorant Media", "2023-02", null,
            "Own the dbt models and BigQuery warehouse behind subscription reporting; telemetry tables stayed within five minutes of source for three years.",
            ["sql", "dbt", "bigquery"], { metrics: ["3 yrs freshness"] }),
        ],
        expected: ["2+ years of SQL data engineering experience", "Experience with an ELT tool (dbt or similar)"],
        gaps: [],
        tags: ["quality-cap"],
        note: "Complete evidence; the posting itself is too thin to read (150 characters), which is what this class measures.",
      }),
      cand("fb-020", {
        persona: "career_changer", label: "plausible",
        laneTitles: ["Analyst", "Reporting Analyst"],
        points: [
          role("Reporting Analyst", "Prairie Bazaar", "2024-01", null,
            "Analyst on subscription reporting: SQL views and one dbt model I inherited and extended.",
            ["sql", "dbt"]),
        ],
        expected: ["Experience with an ELT tool (dbt or similar)"],
        gaps: ["2+ years of SQL data engineering experience"],
        tags: ["quality-cap", "transferable-skills"],
        note: "Two analyst years with SQL and one inherited dbt model; analyst work, not data engineering, so the first must-have honestly stays a gap.",
      }),
      cand("fb-020", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Developer", "Data Analyst"],
        points: [
          project("Weather dashboard", "2026-05", "2026-08", "Holiday project: SQL and dbt sandbox on public weather data.", ["sql", "dbt"]),
        ],
        expected: [],
        gaps: ["2+ years of SQL data engineering experience", "Experience with an ELT tool (dbt or similar)"],
        tags: ["quality-cap"],
        note: "Sandbox only.",
      }),
      cand("fb-020", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Recruiter", "Talent Coordinator"],
        points: [
          role("Talent Coordinator", "Bluebird Staffing", "2022-06", null,
            "Full-cycle recruiting for warehouse clients; 90 hires my best year.",
            ["recruiting"]),
        ],
        expected: [],
        gaps: ["2+ years of SQL data engineering experience", "Experience with an ELT tool (dbt or similar)"],
        tags: ["quality-cap"],
        note: "Recruiting only.",
      }),
    ],
  }),

  // fb-021 — second healthcare domain word in a title: "Product Manager, Patient Engagement" misreads as healthcare.
  posting({
    id: "fb-021", title: "Product Manager, Patient Engagement", company: "Harborline Health Software", location: "Boston, MA", remote: true,
    laneName: "Product management", tags: ["domain-words-in-title"],
    about: "Harborline Health Software sells scheduling and reminders to clinic groups. This seat owns the patient-engagement line: the reminder flows, the self-service booking surface, and the metrics that show the front desk fewer calls.",
    doing: [
      "Own the reminder-flow roadmap end to end with a two-engineer pod",
      "Track activation and call-deflection metrics and share them with customers plainly",
      "Comfortable partnering directly with clinical and design partners under HIPAA boundaries",
    ],
    aboutUs: "Serving 340 clinic groups; product is eight people.",
    must: [
      ["5+ years of product management experience", 1],
      ["Experience shipping healthcare software end to end", 0.9],
      ["Experience defining and tracking product metrics", 0.8],
      ["Comfortable partnering directly with engineering and design", 0.7],
    ],
    nice: [["Direct patient-facing product experience", 0.4]],
    skills: [
      { name: "SQL", level: "basic", years: null, required: false },
      { name: "Amplitude", level: "working", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "product management", yearsMin: 5,
    responsibilities: ["Own reminder-flow roadmap", "Own activation and call-deflection metrics", "Partner with clinical and design"],
    candidates: [
      cand("fb-021", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Senior Product Manager", "Product Manager"],
        points: [
          role("Senior Product Manager", "Wellfleet Clinics Software", "2020-08", null,
            "Own the intake and reminder surfaces for clinic software: shipped HIPAA-safe self-booking end to end with my pod, own the call-deflection metric cut of 34 percent, and partner daily with clinical and design leads.",
            ["sql", "amplitude", "figma", "product strategy"], { metrics: ["34% deflection", "340 clinics"] }),
        ],
        expected: ["5+ years of product management experience", "Experience shipping healthcare software end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        gaps: [],
        tags: ["domain-words-in-title"],
        note: "Complete PM evidence in exactly this domain; the title's patient word is content, not family.",
      }),
      cand("fb-021", {
        persona: "senior_ic", label: "plausible",
        laneTitles: ["Product Manager", "Digital Product Manager"],
        points: [
          role("Product Manager", "Crestline Loyalty", "2021-05", null,
            "Own the loyalty App: activation metrics in Amplitude, spec-and-ship cadence with a two-engineer pod, refresh every quarter.",
            ["amplitude", "figma"], { metrics: ["+18% activation"] }),
          role("Associate Product Manager", "Crestline Loyalty", "2019-09", "2021-04", "APM on the same App; owned the refer-a-friend flow.", ["figma"]),
        ],
        expected: ["5+ years of product management experience", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        gaps: ["Experience shipping healthcare software end to end"],
        tags: ["domain-words-in-title"],
        note: "Six PM years outside healthcare; the healthcare-shipping must-have is the one honest gap.",
      }),
      cand("fb-021", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Associate Product Manager", "Product Growth Associate"],
        points: [
          role("Product Growth Associate", "Bluewave Edtech", "2025-08", null,
            "Growth seat on a study-planning App: own activation experiments and the retention dashboard.",
            ["amplitude"]),
        ],
        expected: ["Experience defining and tracking product metrics"],
        gaps: ["5+ years of product management experience", "Experience shipping healthcare software end to end", "Comfortable partnering directly with engineering and design"],
        tags: ["domain-words-in-title"],
        note: "One growth-associate year.",
      }),
      cand("fb-021", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["High School Teacher", "Science Teacher"],
        points: [
          role("Science Teacher", "Cove Hollow High", "2021-09", null,
            "Biology and environmental science for 140 students a year; sponsor of the health careers club.",
            ["teaching", "curriculum development"]),
        ],
        expected: [],
        gaps: ["5+ years of product management experience", "Experience shipping healthcare software end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"],
        tags: ["domain-words-in-title"],
        note: "Health-adjacent teaching only.",
      }),
    ],
  }),

  // fb-022 — third domain-word shape: "Software Engineer, Marketing Cloud" misreads as marketing while the work is
  // backend engineering on a messaging platform.
  posting({
    id: "fb-022", title: "Software Engineer, Marketing Cloud", company: "Vireo Cloud", location: "San Francisco, CA", remote: true,
    laneName: "Software engineering", tags: ["domain-words-in-title"],
    about: "Vireo Cloud's marketing-cloud division runs the campaign delivery service: 900M messages a month across email, SMS, and push. This seat is a backend engineer on the delivery pipeline itself.",
    doing: [
      "Own delivery worker services in Go that move 900M messages a month under strict rate limits",
      "Design the queue back-pressure model with the platform team; own your services' on-call",
      "Keep the sending reputation heuristics honest against real abuse",
    ],
    aboutUs: "The marketing-cloud division is one of four product lines; the division's engineering group is 60 people.",
    must: [
      ["4+ years of backend engineering experience with Go, Java, or Python", 1],
      ["Experience operating high-throughput or rate-limited services", 0.9],
      ["Comfortable working with queues and back-pressure", 0.8],
    ],
    nice: [["Experience with email or SMS deliverability", 0.4]],
    skills: [
      { name: "Go", level: "advanced", years: 4, required: true },
      { name: "Kafka", level: "working", years: 2, required: false },
      { name: "Redis", level: "working", years: null, required: false },
    ],
    seniority: "senior", roleFamily: "backend engineering", yearsMin: 4,
    responsibilities: ["Own delivery worker services", "Design queue back-pressure", "Keep reputation heuristics honest"],
    candidates: [
      cand("fb-022", {
        persona: "senior_ic", label: "strong",
        laneTitles: ["Software Engineer", "Senior Backend Engineer"],
        points: [
          role("Senior Backend Engineer", "Marlow Systems", "2021-04", null,
            "Own the newsletter delivery workers in Go under send-rate limits: queue back-pressure across 12 consumers, p99 send latency enforced, and my services' pager rotation every sixth week.",
            ["go", "kafka", "redis", "kubernetes"], { metrics: ["500M sends/mo"] }),
          role("Backend Engineer", "Percheron Maps", "2018-11", "2021-03",
            "Go APIs and the worker queues behind tile rendering.",
            ["go", "kafka", "postgresql"]),
        ],
        expected: ["4+ years of backend engineering experience with Go, Java, or Python", "Experience operating high-throughput or rate-limited services", "Comfortable working with queues and back-pressure"],
        gaps: [],
        tags: ["domain-words-in-title"],
        note: "Backend evidence complete; the division name in the title is not the candidate's function.",
      }),
      cand("fb-022", {
        persona: "contractor", label: "plausible",
        laneTitles: ["Backend Engineer", "Contract Software Engineer"],
        points: [
          role("Backend Engineer, Contract", "Foxfire Tickets", "2023-10", null,
            "Contract backend on the ticket-issuing workers in Go: queue back-pressure were the core problem and I designed the overflow path used by the two biggest onsales.",
            ["go", "kafka", "kubernetes"]),
          role("Backend Engineer, Contract", "Juniperos Games", "2023-04", "2023-11",
            "Go services for matchmaking; my first production queue design.",
            ["go", "redis"]),
        ],
        expected: ["Experience operating high-throughput or rate-limited services", "Comfortable working with queues and back-pressure"],
        gaps: ["4+ years of backend engineering experience with Go, Java, or Python"],
        tags: ["domain-words-in-title"],
        note: "Queue work is real and recent; contract tenure sums to about 3.4 years, under the stated 4+.",
      }),
      cand("fb-022", {
        persona: "new_grad", label: "weak",
        laneTitles: ["Junior Software Engineer", "Backend Engineer"],
        points: [
          role("Software Engineer Intern", "Copperline Health", "2026-06", "2026-09",
            "Intern project: reminder scheduling endpoints in Go behind the patient portal.",
            ["go", "postgresql"]),
          edu("B.S. Computer Science", "2026-06", "distributed-systems coursework"),
        ],
        expected: [],
        gaps: ["4+ years of backend engineering experience with Go, Java, or Python", "Experience operating high-throughput or rate-limited services", "Comfortable working with queues and back-pressure"],
        tags: ["domain-words-in-title"],
        note: "One internship; no queue or throughput evidence.",
      }),
      cand("fb-022", {
        persona: "non_tech", label: "irrelevant",
        laneTitles: ["Marketing Manager", "Lifecycle Marketing Manager"],
        points: [
          role("Lifecycle Marketing Manager", "Alder Bank", "2021-02", null,
            "Own the message calendar and lifecycle campaigns across email and SMS for 400k customers; A/B tested subject lines weekly.",
            ["email marketing", "segmentation"]),
        ],
        expected: [],
        gaps: ["4+ years of backend engineering experience with Go, Java, or Python", "Experience operating high-throughput or rate-limited services", "Comfortable working with queues and back-pressure"],
        tags: ["domain-words-in-title"],
        note: "A genuine marketer - the family a title-only read could confuse this posting with.",
      }),
    ],
  }),
];
