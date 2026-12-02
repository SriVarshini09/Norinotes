import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { noSleep, routeFetch } from "../__fixtures__/helpers.js";
import type { ListResult } from "../types.js";
import { careersSite, normaliseCareersToken } from "./careers-site.js";

const fx = (name: string) => readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), "utf8");
const asList = (r: unknown): ListResult => r as ListResult;
const detail = fx("careers-detail.html");
const closed = fx("careers-closed.html");

describe("normaliseCareersToken", () => {
  it("lowercases the host and keeps the path", () => {
    expect(normaliseCareersToken("https://Careers.ACMEO.example/Careers/")).toBe("https://careers.acmeo.example/Careers");
    expect(normaliseCareersToken("http://acmeo.example/jobs")).toBe("https://acmeo.example/jobs");
    expect(normaliseCareersToken("acmeo.example/careers")).toBe("https://acmeo.example/careers");
    expect(normaliseCareersToken("https://acmeo.example")).toBe("https://acmeo.example");
  });

  it("drops fragments, queries, tracking params and trailing slashes", () => {
    expect(normaliseCareersToken("https://acmeo.example/careers?utm_source=newsletter&ref=x#openings")).toBe("https://acmeo.example/careers");
    expect(normaliseCareersToken("https://acmeo.example/careers/")).toBe("https://acmeo.example/careers");
  });

  it("refuses anything that is not a web URL", () => {
    expect(normaliseCareersToken("not a url")).toBeNull();
    expect(normaliseCareersToken("ftp://acmeo.example/jobs")).toBeNull();
    expect(normaliseCareersToken("localhost")).toBeNull();
  });
});

describe("careersSite listJobs", () => {
  const token = "https://careers.initech.example/jobs";
  const detailUrl = (slug: string) => `https://careers.initech.example/jobs/${slug}`;
  const routes = () => routeFetch({
    [detailUrl("backend-engineer")]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
    ["https://careers.initech.example/jobs/284/platform-engineer"]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
    [`${detailUrl("qa-engineer")}?utm_source=newsletter`]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
    ["https://careers.initech.example/positions/data-analyst"]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
    [detailUrl("designer")]: () => new Response(
      detail.replace("Austin", "Remote").replace(/"jobLocation".*,\n/, '"jobLocationType": "TELECOMMUTE",\n'),
      { status: 200, headers: { "content-type": "text/html" } },
    ),
    [`${token}?page=2`]: () => new Response(fx("careers-listing-2.html"), { status: 200, headers: { "content-type": "text/html" } }),
    [`${token}/page/1`]: () => new Response("not found", { status: 404 }),
    [token]: () => new Response(fx("careers-listing.html"), { status: 200, headers: { "content-type": "text/html" } }),
  });

  it("follows links and pagination, collects embedded postings, and dedupes", async () => {
    const f = routes();
    const r = asList(await careersSite.listJobs(token, { fetch: f }));
    expect(r.notFound).toBeUndefined();
    expect(r.complete).toBe(true);
    expect(r.jobs.map((j) => j.externalId).sort()).toEqual([
      detailUrl("backend-engineer"), "https://careers.initech.example/positions/data-analyst", detailUrl("designer"),
      "https://careers.initech.example/jobs/284/platform-engineer", detailUrl("qa-engineer"), detailUrl("staff-engineer"),
    ].sort());
    const backend = r.jobs.find((j) => j.externalId === detailUrl("backend-engineer"));
    expect(backend).toMatchObject({
      atsType: "careers-site", companyName: "Initech Example", companyToken: token, title: "Backend Engineer",
      location: "Austin, TX, US", remote: false, postedAt: new Date("2026-11-28"),
      applyUrl: detailUrl("backend-engineer"),
    });
    expect(backend?.descriptionText).toBe("Build services in Go.\n\n- 3 years of Go\n- Postgres");
    expect(r.jobs.find((j) => j.externalId === detailUrl("designer"))).toMatchObject({ remote: true });
    // The staff engineer was embedded on the listing page as a @graph posting; its link is never fetched.
    const calls = f.mock.calls.map((c) => String(c[0]));
    expect(calls.filter((u) => u.endsWith("/jobs/staff-engineer"))).toHaveLength(0);
    // Links to other hosts and to LinkedIn are never fetched.
    expect(calls.some((u) => u.includes("greenhouse.io") || u.includes("linkedin.com") || u.includes("othertable"))).toBe(false);
  });

  it("never fetches the same job page twice, whatever the link spelling", async () => {
    const f = routes();
    await careersSite.listJobs(token, { fetch: f });
    const calls = f.mock.calls.map((c) => String(c[0]));
    expect(calls.filter((u) => u.startsWith(detailUrl("qa-engineer")))).toHaveLength(1);
  });

  it("answers notFound when the listing page is 404", async () => {
    const r = asList(await careersSite.listJobs(token, { fetch: routeFetch({}) }));
    expect(r).toMatchObject({ jobs: [], complete: true, notFound: true });
  });

  it("a 200 listing page with no links and no embedded postings is empty, not notFound", async () => {
    const f = routeFetch({ [token]: () => new Response("<html><body><p>No openings right now.</p></body></html>") });
    const r = asList(await careersSite.listJobs(token, { fetch: f }));
    expect(r).toMatchObject({ jobs: [], complete: true });
    expect(r.notFound).toBeUndefined();
  });

  it("a detail page that fails marks the read incomplete; a closed posting is skipped", async () => {
    const f = routeFetch({
      [detailUrl("backend-engineer")]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
      ["https://careers.initech.example/jobs/284/platform-engineer"]: () => new Response("boom", { status: 500 }),
      [`${detailUrl("qa-engineer")}?utm_source=newsletter`]: () => new Response(closed, { status: 200, headers: { "content-type": "text/html" } }),
      ["https://careers.initech.example/positions/data-analyst"]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
      [detailUrl("staff-engineer")]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
      [`${token}?page=2`]: () => new Response(fx("careers-listing.html"), { status: 200, headers: { "content-type": "text/html" } }),
      [token]: () => new Response(fx("careers-listing.html"), { status: 200, headers: { "content-type": "text/html" } }),
    });
    const r = asList(await careersSite.listJobs(token, { fetch: f, ...noSleep }));
    expect(r.complete).toBe(false);
    expect(r.jobs.map((j) => j.externalId)).toContain(detailUrl("backend-engineer"));
    expect(r.jobs.map((j) => j.externalId)).not.toContain(detailUrl("qa-engineer"));
  });

  it("stops after MAX_PAGES listing pages and reports an incomplete read", async () => {
    const page = (n: number) => `<!doctype html><html><body>
      <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"JobPosting","title":"Engineer ${n}",
       "url":"https://big.example/jobs/engineer-${n}","description":"<p>Number ${n}.</p>",
       "hiringOrganization":{"name":"Big"},"datePosted":"2026-11-28"}
      </script>
      <a href="/jobs/engineer-${n}">Engineer ${n}</a>
      <a href="/jobs?page=${n + 1}">Next</a>
    </body></html>`;
    const pageOf = (url: string) => new Response(page(Number(new URL(url).searchParams.get("page")) || 1), { status: 200, headers: { "content-type": "text/html" } });
    const f = routeFetch({
      "https://big.example/jobs?page=": (u) => pageOf(String(u)),
      "https://big.example/jobs": () => pageOf("https://big.example/jobs?page=1"),
    });
    const r = asList(await careersSite.listJobs("https://big.example/jobs", { fetch: f, ...noSleep }));
    expect(r.complete).toBe(false);
    expect(r.jobs.length).toBeGreaterThanOrEqual(20);
    // 20 listing pages (the first MAX_PAGES reads), their detail fetches, and one robots.txt read.
    const feedCalls = f.mock.calls.map((c) => String(c[0])).filter((u) => !u.endsWith("/robots.txt"));
    expect(feedCalls.length).toBeLessThanOrEqual(20 + 60);
  });

  it("caps candidate links per read and reports an incomplete read", async () => {
    const listing = `<!doctype html><html><body>${Array.from({ length: 110 }, (_, i) =>
      `<a href="/jobs/engineer-${i}">Engineer ${i}</a>`).join("")}</body></html>`;
    const f = routeFetch({ "https://big.example/jobs": () => new Response(listing, { status: 200, headers: { "content-type": "text/html" } }) });
    const r = asList(await careersSite.listJobs("https://big.example/jobs", { fetch: f, ...noSleep }));
    expect(r.complete).toBe(false);
    const feedCalls = f.mock.calls.map((c) => String(c[0])).filter((u) => !u.endsWith("/robots.txt"));
    expect(feedCalls.length).toBeLessThanOrEqual(1 + 60); // the listing page plus at most MAX_DETAILS detail pages
  });
});

describe("careersSite fetchJob and parseUrl", () => {
  const token = "https://careers.initech.example/jobs";
  const id = "https://careers.initech.example/jobs/backend-engineer";

  it("reads one posting and gives up when it is gone, closed, foreign, or unreadable", async () => {
    const f = routeFetch({
      [id]: () => new Response(detail, { status: 200, headers: { "content-type": "text/html" } }),
      "https://careers.initech.example/jobs/gone": () => new Response("not found", { status: 404 }),
      "https://careers.initech.example/jobs/closed": () => new Response(closed, { status: 200, headers: { "content-type": "text/html" } }),
      "https://careers.initech.example/jobs/broken": () => new Response("boom", { status: 500 }),
    });
    expect(await careersSite.fetchJob?.(token, id, { fetch: f })).toMatchObject({
      atsType: "careers-site", companyName: "Initech Example", companyToken: token, title: "Backend Engineer",
      externalId: id, applyUrl: id,
    });
    expect(await careersSite.fetchJob?.(token, "https://careers.initech.example/jobs/gone", { fetch: f })).toBeNull();
    expect(await careersSite.fetchJob?.(token, "https://careers.initech.example/jobs/closed", { fetch: f })).toBeNull();
    expect(await careersSite.fetchJob?.(token, "https://evil.example/jobs/backend-engineer", { fetch: f })).toBeNull();
    await expect(careersSite.fetchJob?.(token, "https://careers.initech.example/jobs/broken", { fetch: f, ...noSleep })).rejects.toThrow(/500/);
  });

  it("never recognises a URL generically; entry is through the registry", () => {
    expect(careersSite.parseUrl("https://careers.initech.example/jobs/backend-engineer")).toBeNull();
    expect(careersSite.parseUrl("https://example.com/careers/1")).toBeNull();
    expect(careersSite.parseUrl("https://boards.greenhouse.io/acme/jobs/4001")).toBeNull();
  });
});
