import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boardCandidates, companies, eq, hintCompanies } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { json, noSleep, routeFetch, withRobots } from "../__fixtures__/helpers.js";
import {
  ARBEITNOW_URL, HINT_FEED_SOURCES, JOBICY_URL, MUSE_URL, REMOTEOK_URL, REMOTIVE_URL, WWR_URL, parseAggregatorSlugs,
  parseArbeitnow, parseHnWhoishiring, parseJobicy, parseMuse, parseRemoteOk, parseRemotive, parseWwrRss, resolveHintNames, saveHintNames,
} from "./hints.js";
import { WORKABLE_FEED_URL, resolveWorkableSlug, scanWorkableFeed, workableBoardFeedSource } from "./workable-board.js";

describe("hint feed parsers", () => {
  it("remotive: the company names become hints, board URLs inside the posting text become candidates", () => {
    const feed = parseRemotive({
      jobs: [
        { company_name: "Acme Robotics", url: "https://remotive.com/remote-jobs/x", description: "<p>Apply at https://boards.greenhouse.io/acme or https://jobs.lever.co/acmelabs</p>" },
        { company_name: "Acme, Inc.", url: "https://remotive.com/remote-jobs/y", description: "" },
        { company_name: "", url: "", description: "" },
      ],
    });
    expect(feed.names).toEqual(["Acme Robotics", "Acme, Inc."]);
    expect(feed.boards.map((b) => `${b.atsType}|${b.token}`)).toEqual(["greenhouse|acme", "lever|acmelabs"]);
  });

  it("remoteok: the legal notice is not a job and case-only duplicates are one hint row in the end", () => {
    const feed = parseRemoteOk([
      { legal: "API Terms of Service ..." },
      { company: "Beta Inc.", url: "https://remoteok.com/remote-jobs/1", description: "see https://jobs.ashbyhq.com/betalabs" },
      { company: "beta inc.", url: "https://remoteok.com/remote-jobs/2", description: "" },
      { company: "", description: "" },
    ]);
    expect(feed.names).toEqual(["Beta Inc.", "beta inc."]);
    expect(feed.boards.map((b) => b.token)).toEqual(["betalabs"]);
  });

  it("jobicy, arbeitnow and muse read their own field names", () => {
    expect(parseJobicy({ jobs: [{ companyName: "Cycio", jobDescription: "", url: "https://jobicy.com/jobs/1" }] }).names).toEqual(["Cycio"]);
    expect(parseArbeitnow({ data: [{ company_name: "Arbeit GmbH", description: "" }] }).names).toEqual(["Arbeit GmbH"]);
    expect(parseMuse({ jobs: [{ company: { name: "Muse Corp" }, contents: "" }] }).names).toEqual(["Muse Corp"]);
    expect(parseMuse({ jobs: [{}] }).names).toEqual([]);
  });

  it("weworkremotely: the item title leads with the company", () => {
    const xml = [
      "<rss><channel>",
      "<item><title>WeVote: Newsletter Team Co-Lead</title><description><![CDATA[<p>apply at https://boards.greenhouse.io/wv</p>]]></description></item>",
      "<item><title>RHONDOS Inc: Director, Solutions Engineering</title><description><![CDATA[]]></description></item>",
      "<item><title>No colon here</title><description><![CDATA[]]></description></item>",
      "</channel></rss>",
    ].join("\n");
    const feed = parseWwrRss(xml);
    expect(feed.names).toEqual(["WeVote", "RHONDOS Inc"]);
    expect(feed.boards.map((b) => b.token)).toEqual(["wv"]);
  });

  it("hn who is hiring: the first line leads, URLs never become names, board links are found inside comments", () => {
    const story = { hits: [{ objectID: "50716606", title: "Ask HN: Who is hiring? (December 2026)" }] };
    const comments = {
      hits: [
        { comment_text: "Acme Robotics | New York | <a href=\"https://jobs.lever.co/acmerobotics\">apply</a> | REMOTE" },
        { comment_text: "<p>SentiLink | https://www.sentilink.com/ | Engineering</p>" },
        { comment_text: "" },
      ],
    };
    const feed = parseHnWhoishiring(story, comments);
    expect(feed.names).toEqual(["Acme Robotics", "SentiLink"]);
    expect(feed.boards.map((b) => b.token)).toEqual(["acmerobotics"]);
  });

  it("the aggregator slug file keeps slug-like tokens and drops plain digit junk", () => {
    const out = parseAggregatorSlugs(JSON.stringify(["10up", "103644278", "12twenty", "1456754456yhgbhfg", "", "x", 5, "  indextank  "]));
    expect(out.map((b) => b.token)).toEqual(["10up", "12twenty", "1456754456yhgbhfg", "indextank"]);
  });
});

describe("hint feed sources over the wire", () => {
  it("each enabled feed source answers the API its id names and files the names it heard", async () => {
    const fetch = withRobots(routeFetch({
      [REMOTIVE_URL]: () => json({ jobs: [{ company_name: "Acme Robotics", url: "https://remotive.com/x", description: "" }] }),
      [REMOTEOK_URL]: () => json([{ legal: "x" }, { company: "Beta Inc." }]),
      [WWR_URL]: () => new Response("<rss><channel><item><title>Gamma Ltd: Engineer</title></item></channel></rss>", { headers: { "content-type": "application/rss+xml" } }),
      [JOBICY_URL]: () => json({ jobs: [{ companyName: "Delta Oy", url: "" }] }),
      [ARBEITNOW_URL]: () => json({ data: [{ company_name: "Epsilon SIA" }] }),
      [MUSE_URL]: () => json({ jobs: [{ company: { name: "Zeta LLC" } }] }),
      ["https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=3"]: () =>
        json({ hits: [{ objectID: "1", title: "Ask HN: Who is hiring? (December 2026)" }] }),
      ["https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_1&hitsPerPage=1000"]: () =>
        json({ hits: [{ comment_text: "Theta Labs | REMOTE" }] }),
    }));
    expect(HINT_FEED_SOURCES.map((s) => s.id)).toEqual([
      "hint:remotive", "hint:remoteok", "hint:weworkremotely", "hint:jobicy", "hint:arbeitnow", "hint:muse", "hint:hn-whoishiring",
    ]);
    // remotive is off: its robots.txt disallows /api/* for every agent
    expect(HINT_FEED_SOURCES[0]!.disabledReason({})).toMatch(/robots\.txt/);
    for (const source of HINT_FEED_SOURCES.slice(1)) expect(source.disabledReason({})).toBeNull();
    const t = await createTestDb();
    try {
      const names: string[] = [];
      for (const source of HINT_FEED_SOURCES.slice(1)) {
        const listed = await source.list({ db: t.db, download: async () => null, env: {}, fetch: fetch as typeof fetch });
        if ("namesSaved" in listed) expect(listed.namesSaved).toBe(1);
        const rows = await t.db.select().from(hintCompanies);
        for (const row of rows) if (row.sources.includes(source.id) && !names.includes(row.name)) names.push(row.name);
      }
      // remotive's parser works when it is asked directly (the day robots.txt allows it again)
      const remotive = await HINT_FEED_SOURCES[0]!.list({ db: t.db, download: async () => null, env: {}, fetch: fetch as typeof fetch });
      expect("namesSaved" in remotive && remotive.namesSaved).toBe(1);
      expect(names).toEqual(["Beta", "Gamma", "Delta Oy", "Epsilon SIA", "Zeta", "Theta Labs"]);
    } finally {
      await t.close();
    }
  });
});

describe("workable customer-wide XML feed", () => {
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?><source><publisher>Workable</publisher>',
    "<job><title><![CDATA[Engineer]]></title><url><![CDATA[https://apply.workable.com/j/AAA111]]></url><company><![CDATA[Acme Robotics]]></company><country><![CDATA[US]]></country></job>",
    "<job><title><![CDATA[Agent]]></title><url><![CDATA[https://apply.workable.com/j/BBB222]]></url><company><![CDATA[Overseas Ltd]]></company><country><![CDATA[IN]]></country></job>",
    "<job><title><![CDATA[Nurse]]></title><url><![CDATA[https://apply.workable.com/j/CCC333]]></url><company><![CDATA[Same Again]]></company></job>",
    "</source>",
  ].join("");

  it("streams the feed in chunks and keeps one short code per company", async () => {
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < xml.length; i += 130) chunks.push(new TextEncoder().encode(xml.slice(i, i + 130)));
    const fetch = withRobots(routeFetch({
      [WORKABLE_FEED_URL]: () => new Response(new ReadableStream({
        start(controller) { for (const c of chunks) controller.enqueue(c); controller.close(); },
      }), { headers: { "content-type": "application/xml" } }),
    }));
    const entries = await scanWorkableFeed({ fetch: fetch as typeof fetch });
    expect(entries.map((e) => e.company)).toEqual(["Acme Robotics", "Overseas Ltd", "Same Again"]);
    expect(entries[0]).toEqual({ company: "Acme Robotics", shortCode: "AAA111", country: "US" });
  });

  it("following the short URL names the account slug", async () => {
    const fetch = routeFetch({
      "https://apply.workable.com/j/AAA111": () => new Response(null, { status: 301, headers: { location: "https://apply.workable.com/acmerobotics/j/AAA111" } }),
    });
    expect(await resolveWorkableSlug("AAA111", { fetch: fetch as never, ...noSleep })).toBe("acmerobotics");
    expect(await resolveWorkableSlug("NOPE000", { fetch: fetch as never, ...noSleep })).toBeNull();
  });

  it("the source files US hint names with their origin and follows a bounded number of short codes", async () => {
    const fetch = withRobots(routeFetch({
      [WORKABLE_FEED_URL]: () => new Response(xml, { headers: { "content-type": "application/xml" } }),
      "https://apply.workable.com/j/": (url) => new Response(null, {
        status: 301,
        headers: { location: `https://apply.workable.com/slug-${(url.match(/j\/([A-Z0-9]+)/)?.[1] ?? "x").toLowerCase()}/j/x` },
      }),
    }));
    const t = await createTestDb();
    try {
      const listed = await workableBoardFeedSource.list({ db: t.db, download: async () => null, env: { HINTS_WORKABLE_RESOLVE: "2" }, fetch: fetch as typeof fetch }) as { boards: { token: string; name: string }[]; namesSaved: number };
      expect(listed.boards.map((b) => b.token)).toEqual(["slug-aaa111", "slug-ccc333"]);
      expect(listed.namesSaved).toBe(2);
      const rows = await t.db.select().from(hintCompanies);
      const acme = rows.find((r) => r.name === "Acme Robotics")!;
      expect(acme.origin).toEqual({ system: "workable", shortCode: "AAA111" });
      expect(acme.sources).toContain("hint:workable-board");
      expect(rows.some((r) => r.name === "Overseas Ltd")).toBe(false);
    } finally {
      await t.close();
    }
  });
});

describe("resolveHintNames", () => {
  let t: TestDb;
  beforeAll(async () => { t = await createTestDb(); });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.db.delete(hintCompanies);
    await t.db.delete(boardCandidates);
    await t.db.delete(companies);
  });

  const gh = (company = "Acme Robotics") => ({
    jobs: [{ id: 1, title: "Software Engineer", absolute_url: "https://job-boards.greenhouse.io/x/jobs/1", first_published: new Date().toISOString(), location: { name: "Austin, TX" }, company_name: company }],
    meta: { total: 1 },
  });

  it("a name that resolves becomes a board candidate under the hint source's id", async () => {
    await saveHintNames(t.db, "hint:remotive", ["Acme Robotics"], new Date());
    const fetch = withRobots(routeFetch({
      "https://boards-api.greenhouse.io/v1/boards/": (url) => (url.includes("acmerobotics") ? json(gh()) : json({ jobs: [] })),
    }));
    const out = await resolveHintNames(t.db, { fetch: fetch as never, ...noSleep, now: () => new Date() });
    expect(out.found).toBe(1);
    const candidate = (await t.db.select().from(boardCandidates))[0]!;
    expect(candidate.atsType).toBe("greenhouse");
    expect(candidate.atsToken).toBe("acmerobotics");
    expect(candidate.sources).toEqual(["hint:remotive"]);
    const hint = (await t.db.select().from(hintCompanies))[0]!;
    expect(hint.status).toBe("resolved");
  });

  it("a name already in the registry resolves as known, with the registry row", async () => {
    const company = (await t.db.insert(companies).values({ name: "Beta Inc", atsType: "lever", atsToken: "betainc", host: "lever" }).returning())[0]!;
    await saveHintNames(t.db, "hint:remoteok", ["Beta Inc Ltd"], new Date());
    const out = await resolveHintNames(t.db, { now: () => new Date() });
    expect(out.known).toBe(1);
    const hint = (await t.db.select().from(hintCompanies))[0]!;
    expect(hint.status).toBe("resolved");
    expect(hint.companyId).toBe(company.id);
  });

  it("a name that answers to nothing waits, then dies after five tries", async () => {
    const offline = withRobots(routeFetch({})); // every board answers 404: nothing exists
    await saveHintNames(t.db, "hint:jobicy", ["Ghost Company"], new Date());
    for (let i = 0; i < 6; i++) {
      const out = await resolveHintNames(t.db, { fetch: offline as never, ...noSleep, now: () => new Date(Date.now() + i * 8 * 86_400_000) });
      if (i < 4) expect(out.failed).toBe(1);
      if (i === 4) expect(out.dead).toBe(1);
      if (i > 4) expect(out.probed).toBe(0);
    }
    const hint = (await t.db.select().from(hintCompanies))[0]!;
    expect(hint.status).toBe("dead");
  });

  it("a repeated sighting by another feed does not revive a dead name", async () => {
    const offline = withRobots(routeFetch({})); // every board answers 404: nothing exists
    await saveHintNames(t.db, "hint:jobicy", ["Ghost Company"], new Date());
    await resolveHintNames(t.db, { fetch: offline as never, ...noSleep, now: () => new Date(Date.now() + 30 * 86_400_000) });
    // five misses make it dead (see the test above); a new sighting does not undo that
    await t.db.update(hintCompanies).set({ attempts: 5, status: "dead", nextResolveAt: null });
    const again = await saveHintNames(t.db, "hint:remoteok", ["Ghost Company"], new Date());
    expect(again).toEqual({ saved: 0, known: 1 });
    const hint = (await t.db.select().from(hintCompanies).where(eq(hintCompanies.name, "Ghost Company")))[0]!;
    expect(hint.status).toBe("dead");
  });
});
