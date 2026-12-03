import { describe, expect, it } from "vitest";
import { heuristicPoints } from "./heuristic.js";
import { SAMPLE_RESUME } from "./testkit.js";
import { extractMetrics, extractScope, normalizeDate, sectionOf } from "./text.js";

describe("heuristicPoints", () => {
  const points = heuristicPoints(SAMPLE_RESUME);
  const find = (kind: string, title: string) => points.find((p) => p.kind === kind && p.title.startsWith(title));

  it("finds roles with organisation, dates, skills, scope and metrics", () => {
    const role = find("role", "Senior Software Engineer")!;
    expect(role).toMatchObject({ org: "Acme Cloud", startDate: "2021-01", endDate: null, sourceQuote: "Senior Software Engineer | Acme Cloud | Jan 2021 - Present" });
    expect(role.skills).toEqual(expect.arrayContaining(["Kubernetes", "Kafka", "Microservices"]));
    expect(role.scope).toMatchObject({ teamSize: 5, users: 2_000_000 });
    expect(role.metrics.map((m) => m.unit)).toContain("%");
    expect(find("role", "Software Engineer")).toMatchObject({ org: "Beta Labs", startDate: "2018-06", endDate: "2020-12" });
  });

  it("makes an achievement of each bullet that carries a number, quoting the bullet", () => {
    const a = points.filter((p) => p.kind === "achievement");
    expect(a.map((p) => p.sourceQuote)).toEqual(expect.arrayContaining(["• Reduced cloud spend by $120K per year"]));
    expect(a.find((p) => p.text.startsWith("Reduced"))!.metrics[0]).toMatchObject({ value: 120_000, unit: "USD" });
  });

  it("reads projects, education and skill lists", () => {
    expect(find("project", "Resume Graph")).toMatchObject({ startDate: "2023", skills: ["TypeScript", "PostgreSQL"] });
    expect(find("education", "B.S. Computer Science")).toMatchObject({ org: "State University", startDate: "2014", endDate: "2018" });
    expect(find("skill", "Languages")!.skills).toEqual(["Python", "TypeScript", "Go", "JavaScript"]);
    expect(find("skill", "Infrastructure")!.skills).toEqual(["Kubernetes", "Docker", "Terraform", "AWS"]);
  });

  it("recovers points from a resume with prose descriptions and a different header style", () => {
    const p = heuristicPoints(`Work History\nData Analyst at Globex Corporation (March 2019 to August 2021)\nBuilt weekly dashboards in Tableau and SQL that executives used to track revenue across 14 regions every Monday morning.\n\nTechnical Skills\nSQL, Tableau, Excel`);
    expect(p[0]).toMatchObject({ kind: "role", title: "Data Analyst", org: "Globex Corporation", startDate: "2019-03", endDate: "2021-08" });
    expect(p[0]!.skills).toEqual(expect.arrayContaining(["Tableau", "SQL"]));
    expect(p.at(-1)).toMatchObject({ kind: "skill", skills: ["SQL", "Tableau", "Excel"] });
  });

  it("returns nothing for text with no structure at all", () => {
    expect(heuristicPoints("hello world")).toEqual([]);
  });
});

describe("text helpers", () => {
  it("normalises dates", () => {
    expect(normalizeDate("Jan 2022")).toBe("2022-01");
    expect(normalizeDate("September, 2019")).toBe("2019-09");
    expect(normalizeDate("03/2020")).toBe("2020-03");
    expect(normalizeDate("2021-7")).toBe("2021-07");
    expect(normalizeDate("2018")).toBe("2018");
    expect(normalizeDate("Present")).toBeNull();
    expect(normalizeDate("sometime")).toBeNull();
  });

  it("recognises section headings, including spaced-out ones", () => {
    expect(sectionOf("PROFESSIONAL EXPERIENCE")).toBe("experience");
    expect(sectionOf("S K I L L S")).toBe("skills");
    expect(sectionOf("Education:")).toBe("education");
    expect(sectionOf("Led a team of 5 engineers")).toBeNull();
  });

  it("extracts metrics and scope from a line", () => {
    expect(extractMetrics("Grew ARR 3x to $4.5M and cut churn 12%").map((m) => [m.value, m.unit])).toEqual([[12, "%"], [4_500_000, "USD"], [3, "x"]]);
    expect(extractScope("Managed a team of 8 designers with a $2M budget for 50K users")).toEqual({ teamSize: 8, users: 50_000, budget: "$2M" });
  });
});

describe("header parsing from the benchmark failures", () => {
  const roles = (text: string) => heuristicPoints(text).filter((p) => p.kind === "role");

  it("keeps a title with a comma instead of dropping it as a location", () => {
    const [r] = roles("EXPERIENCE\nDepartment Supervisor, Home Improvement | Copperline Hardware | Aug 2013 - May 2017\n- Ran the paint department.\n");
    expect(r).toMatchObject({ title: "Department Supervisor, Home Improvement", org: "Copperline Hardware", startDate: "2013-08", endDate: "2017-05" });
  });

  it("keeps a multi-word employer with a comma after the title", () => {
    const [r] = roles("EXPERIENCE\nResearch Assistant | UC San Diego, Rady School | Fall 2021 - Spring 2023\n- Analyzed survey data.\n");
    expect(r).toMatchObject({ title: "Research Assistant", org: "UC San Diego, Rady School", startDate: "2021", endDate: "2023" });
  });

  it("reads a lone date as an open-ended start", () => {
    const [r] = roles("EXPERIENCE\nProduct Analytics Intern | Fernwood Software | Summer 2023\n- Ran A/B tests.\n");
    expect(r).toMatchObject({ title: "Product Analytics Intern", org: "Fernwood Software", startDate: "2023", endDate: null });
  });

  it("splits \"Title, Employer — Location (date)\" without leaving a stray bracket", () => {
    const [r] = roles("EXPERIENCE\nSoftware Engineer Intern, Lumen Health — Remote (Summer 2020)\n- Wrote React screens.\n");
    expect(r).toMatchObject({ title: "Software Engineer Intern", org: "Lumen Health", startDate: "2020" });
  });

  it("strips a product tag from the title and keeps the employer", () => {
    const [r] = roles("EXPERIENCE\nCloud Infrastructure Engineer, Google Cloud | Google | Feb 2022 - Present\n- Built alerting rules.\n");
    expect(r).toMatchObject({ title: "Cloud Infrastructure Engineer", org: "Google" });
  });

  it("reads roles from glued text-layer output", () => {
    const [r] = roles("EXPERIENCE\nDataEngineer|PeachtreeLogistics|Mar2022-Present\n- Builtthedbtmodels.\n");
    expect(r).toMatchObject({ title: "Data Engineer", org: "Peachtree Logistics", startDate: "2022-03", endDate: null });
  });

  it("reads contract work and appointments sections", () => {
    const a = roles("CONTRACT WORK\nData Engineering Contractor | Vantage Health | Feb 2025 - Present\n- Rebuilt the ETL.\n");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ org: "Vantage Health" });
    const b = roles("APPOINTMENTS\nPostdoctoral Research Fellow | University of Michigan, EECS | Sep 2024 - Present\n- Systems research.\n");
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ org: "University of Michigan, EECS" });
  });

  it("splits a flat one-paragraph export at inline entry boundaries", () => {
    const line = "Caleb caleb@example.com (919) 555-0122 Durham, NC. EXPERIENCE: Principal Engineer | Quillon Pay | Mar 2021 - Present | own the settlement platform; cut errors 95%. Senior Software Engineer | Quillon Pay | Jun 2018 - Mar 2021 | built the tokenization service.";
    const found = roles(`${line}\n`);
    expect(found.map((r) => [r.title, r.org, r.startDate])).toEqual([
      ["Principal Engineer", "Quillon Pay", "2021-03"],
      ["Senior Software Engineer", "Quillon Pay", "2018-06"],
    ]);
  });

  it("falls back to the head when no section holds the roles, and only takes entries with an employer or dates", () => {
    const found = heuristicPoints("Walter Briggs, (713) 555-0157, walter.briggs@example.com\n\nOperations Manager | Sabine Field Services | 2018 - Present\n- Run daily operations.\n");
    expect(found.filter((p) => p.kind === "role").map((r) => [r.title, r.org])).toEqual([["Operations Manager", "Sabine Field Services"]]);
    expect(heuristicPoints("hello world").filter((p) => p.kind === "role")).toEqual([]);
  });

  it("does not read certificates in the education section as degrees", () => {
    const edu = heuristicPoints("EDUCATION AND CERTIFICATIONS\nAWS Certified Cloud Practitioner, 2022\nB.A. in Economics, Georgia State University, 2014 - 2018\n").filter((p) => p.kind === "education");
    expect(edu.map((p) => p.title)).toEqual(["B.A. in Economics"]);
    expect(edu[0]).toMatchObject({ org: "Georgia State University", startDate: "2014", endDate: "2018" });
  });

  it("splits glued school and degree, and takes the trailing school without a keyword", () => {
    const edu = heuristicPoints("EDUCATION\nB.S.inStatistics,GeorgiaInstituteofTechnology,2015-2019\n").filter((p) => p.kind === "education");
    expect(edu[0]).toMatchObject({ title: "B.S. in Statistics", org: "Georgia Institute of Technology", startDate: "2015", endDate: "2019" });
    const noKeyword = heuristicPoints("EDUCATION\nB.A. in Economics, UC San Diego, 2018 - 2022\n").filter((p) => p.kind === "education");
    expect(noKeyword[0]).toMatchObject({ title: "B.A. in Economics", org: "UC San Diego" });
  });
});
