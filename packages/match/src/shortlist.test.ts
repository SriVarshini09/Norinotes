import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiUnavailableError, createFakeProvider, fakeEmbedding, setProvider } from "@norinote/ai";
import { MAX_JOB_AGE_HOURS, and, applications, eq, queryRows, shortlist, sql } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { profileEmbedding } from "@norinote/graph";
import { FitMapEntry, isUsPlace } from "@norinote/shared";
import { inlineLanesFitSql, laneFitsJob, locationMatches, titleMatches } from "./lanes.js";
import { OUTCOME_REASON_PREFIX } from "./outcomes.js";
import { buildShortlist as buildWidened, clearRequirementVectorCache, matchNewJobs, saveShortlistRows } from "./shortlist.js";
import { NOW, baseSpec, daysAgo, hoursAgo, seedCompany, seedJob, seedLane, seedPoint, seedUser } from "./test-helpers.js";

let t: TestDb;
let companyId: string;
beforeAll(async () => {
  t = await createTestDb();
  companyId = await seedCompany(t.db);
});
afterAll(() => t.close());
beforeEach(() => clearRequirementVectorCache());
afterEach(() => setProvider(null));
/** These tests pin exactly which jobs the lanes produce, so they run without the widening ladder (widen.test.ts covers it). */
const buildShortlist: typeof buildWidened = (db, userId, o) => buildWidened(db, userId, { widen: false, ...o });

const rowsOf = (userId: string) => t.db.select().from(shortlist).where(eq(shortlist.userId, userId));
const profileVec = (text: string) => fakeEmbedding(text);

describe("buildShortlist: the SQL filter", () => {
  it("keeps open, fresh, unblocked jobs that fit an enabled lane, and nothing else", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: ["Senior Zeta Engineer"], locations: ["San Francisco, CA"], remote: true });
    await seedLane(t.db, userId, { titles: ["Zeta Manager"], locations: [], enabled: false });
    const blocked = await seedCompany(t.db, { name: "Blocked Inc", blocked: true });
    const justRead = await seedCompany(t.db, { name: "Just Read Inc", firstReadAt: hoursAgo(10) });
    const mk = (title: string, over: Parameters<typeof seedJob>[1] extends infer P ? Partial<P> : never = {}) =>
      seedJob(t.db, { companyId, title, embedText: "zeta engineer", spec: baseSpec(), ...over });

    const ok = {
      sf: await mk("Zeta Engineer II"),
      developer: await mk("Staff Zeta Developer, Payments", { location: "San Francisco Bay Area" }),
      remote: await mk("Zeta Engineers", { location: "Remote - US", remote: true }),
      noPostedDate: await mk("Zeta Engineer", { postedAt: null, firstSeenAt: hoursAgo(30) }),
      justInside: await mk("Zeta Engineer, Platform", { postedAt: hoursAgo(MAX_JOB_AGE_HOURS - 1) }),
    };
    const out = {
      tooOld: await mk("Zeta Engineer", { postedAt: hoursAgo(MAX_JOB_AGE_HOURS + 1), firstSeenAt: hoursAgo(MAX_JOB_AGE_HOURS + 1) }),
      oldFirstSeen: await mk("Zeta Engineer", { postedAt: null, firstSeenAt: hoursAgo(MAX_JOB_AGE_HOURS + 1) }),
      // Undated and seen on the board's first read: of unknown age.
      onFirstRead: await mk("Zeta Engineer", { companyId: justRead, postedAt: null, firstSeenAt: hoursAgo(10) }),
      // Seen within 7 days but posted long before.
      oldPosting: await mk("Zeta Engineer", { postedAt: daysAgo(10), firstSeenAt: hoursAgo(5) }),
      closed: await mk("Zeta Engineer", { closedAt: daysAgo(1) }),
      blocked: await seedJob(t.db, { companyId: blocked, title: "Zeta Engineer", embedText: "zeta engineer", spec: baseSpec() }),
      wrongTitle: await mk("Zeta Marketing Manager"),
      disabledLaneTitle: await mk("Zeta Manager"),
      wrongCity: await mk("Zeta Engineer", { location: "London, UK" }),
      // A remote lane takes remote jobs, but only US ones.
      remoteAbroad: await mk("Zeta Engineers", { location: "Remote - Germany", remote: true }),
      noLocation: await mk("Zeta Engineer", { location: null }),
      missingWord: await mk("Zeta Analyst"),
    };
    // A job nobody embedded yet cannot be ranked, so it is not a candidate.
    await seedJob(t.db, { companyId, title: "Zeta Engineer", spec: baseSpec() });

    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("zeta engineer"), now: NOW, candidates: 100 });
    expect(new Set(stats.candidateIds)).toEqual(new Set(Object.values(ok)));
    for (const id of Object.values(out)) expect(stats.candidateIds).not.toContain(id);
  });

  it("agrees with the in-memory lane matcher across many titles and places", async () => {
    const userId = await seedUser(t.db);
    const lanesInput = [
      { name: "A", titles: ["Product Designer", "UX Designer"], locations: ["New York, NY", "United States"], remote: false },
      { name: "B", titles: ["Senior Data Scientist"], locations: ["Austin, TX"], remote: true },
      { name: "C", titles: ["Product Designer"], locations: ["California", "Portland, OR", "Washington, DC", "Cambridge, MA"], remote: false },
      { name: "D", titles: ["Data Analyst"], locations: ["NYC", "SF Bay Area"], remote: false },
      { name: "E", titles: ["ML Engineer", "Product Manager"], locations: ["United States"], remote: false },
    ];
    for (const l of lanesInput) await seedLane(t.db, userId, l);
    const titles = ["Product Designer", "Senior UX Designer II", "Designer", "Data Scientist, Growth", "Data Analyst", "Product Design Lead", "Staff Data Scientists",
      "Data Science Manager", "Machine Learning Engineer", "Product Marketing Manager", "Senior PM, Growth"];
    const places: Array<[string | null, boolean]> = [
      ["New York City", false], ["Remote - US", true], ["Austin, Texas", false], ["Berlin", true], ["Berlin", false], [null, false], ["Chicago, USA", false], ["Denver, CO", true],
      ["San Francisco, CA", false], ["New York, NY", false], ["Portland, ME", false], ["Portland, Oregon", false], ["Seattle, Washington", false],
      ["Washington, D.C.", false], ["Cambridge, MA", false], ["Palo Alto, CA", false], ["Jersey City, NJ", false],
    ];
    const jobsMade: Array<{ id: string; title: string; location: string | null; remote: boolean }> = [];
    for (const title of titles) for (const [location, remote] of places) {
      const id = await seedJob(t.db, { companyId, title: `Theta ${title}`, location, remote, embedText: "designer", spec: baseSpec() });
      jobsMade.push({ id, title: `Theta ${title}`, location, remote });
    }
    // "Theta" is not in any lane title, so make the lanes ignore it: lane words must all be present, so it never matters.
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("designer"), now: NOW, candidates: 1000 });
    const expected = jobsMade.filter((j) => isUsPlace(j.location, j.remote) && lanesInput.some((l) => laneFitsJob({ ...l, enabled: true }, j))).map((j) => j.id);
    expect(expected.length).toBeGreaterThan(10);
    expect(expected.length).toBeLessThan(jobsMade.length);
    expect(new Set(stats.candidateIds)).toEqual(new Set(expected));
  });

  it("lets through every job the in-memory location check accepts, and some it then rejects", async () => {
    const lanePlaces = [
      "United States", "USA", "US", "California", "CA", "Washington", "Oregon", "Texas", "NYC", "New York, NY", "SF Bay Area", "Bay Area",
      "San Francisco, CA", "Portland, OR", "Portland, ME", "Washington, DC", "Cambridge, MA", "Boston, MA", "Seattle", "Rome", "London, UK", "Canada",
    ];
    const jobPlaces = [
      "San Francisco, CA", "San Francisco Bay Area", "New York, NY", "NYC - 1211 Ave of the Americas", "Jersey City, NJ", "Portland, ME",
      "Portland, Oregon", "Seattle, Washington", "Washington, D.C.", "Cambridge, United Kingdom", "Cambridge, MA", "Mountain View, California, United States",
      "Remote - US", "Austin, Texas", "US-CA-San Jose", "Chicago, USA", "London, UK", "Toronto, Canada", "Zürich, Switzerland", "São Paulo, Brasil",
      "Jerome, AZ", "Denver, CO", "Remote - Germany", "2 Locations", "Rome, Italy", "Remote - US; Austin, TX", "U.S.A.", "St. Louis, MO",
    ];
    const made = new Map<string, string>();
    for (const place of jobPlaces) made.set(await seedJob(t.db, { companyId, title: "Mu Engineer", location: place, embedText: "mu" }), place);
    let broader = 0;
    for (const lane of lanePlaces) {
      const rows = await queryRows<{ id: string }>(t.db, sql`SELECT id FROM jobs WHERE title = 'Mu Engineer' AND ${inlineLanesFitSql([{ titles: ["Mu Engineer"], locations: [lane], remote: false }])}`);
      const fromSql = new Set(rows.map((r) => r.id));
      const exact = [...made].filter(([, place]) => locationMatches(lane, place)).map(([id]) => id);
      expect(exact.filter((id) => !fromSql.has(id)).map((id) => `${lane} -> ${made.get(id)}`)).toEqual([]);
      broader += fromSql.size - exact.length;
    }
    expect(broader).toBeGreaterThan(0);
  });

  it("lets through every title the in-memory title check accepts, and some it then rejects", async () => {
    const laneTitles = ["ML Engineer", "Frontend Engineer", "Data Scientist", "Product Manager", "Account Executive", "SWE", "PM", "UX Designer", "Full-Stack Engineer", "Software Engineer"];
    const jobTitles = [
      "Machine Learning Engineer", "Front-End Engineer", "Senior Frontend Engineer", "Data Science Manager", "Senior Data Scientist, Ads",
      "Product Marketing Manager", "Senior Product Manager, Payments", "Executive Assistant to the Account Director", "Account Executive, Mid-Market",
      "Software Engineer II", "Software Engineering Manager", "User Experience Designer", "Full Stack Engineer", "Backend Engineer", "AI/ML Engineer",
    ];
    const made = new Map<string, string>();
    for (const title of jobTitles) made.set(await seedJob(t.db, { companyId, title: `Nu ${title}`, location: null }), `Nu ${title}`);
    let broader = 0;
    for (const lane of laneTitles) {
      const rows = await queryRows<{ id: string }>(t.db, sql`SELECT id FROM jobs WHERE title LIKE 'Nu %' AND ${inlineLanesFitSql([{ titles: [lane], locations: [], remote: false }])}`);
      const fromSql = new Set(rows.map((r) => r.id));
      const exact = [...made].filter(([, title]) => titleMatches(lane, title)).map(([id]) => id);
      expect(exact.filter((id) => !fromSql.has(id)).map((id) => `${lane} -> ${made.get(id)}`)).toEqual([]);
      broader += fromSql.size - exact.length;
    }
    expect(broader).toBeGreaterThan(0);
  });

  it("skips jobs the user already dismissed, applied to or started", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: ["Iota Engineer"], locations: [] });
    const fresh = await seedJob(t.db, { companyId, title: "Iota Engineer", embedText: "iota", spec: baseSpec() });
    const dismissed = await seedJob(t.db, { companyId, title: "Iota Engineer", embedText: "iota", spec: baseSpec() });
    const applied = await seedJob(t.db, { companyId, title: "Iota Engineer", embedText: "iota", spec: baseSpec() });
    const started = await seedJob(t.db, { companyId, title: "Iota Engineer", embedText: "iota", spec: baseSpec() });
    await t.db.insert(shortlist).values([
      { userId, jobId: dismissed, fit: 0.9, status: "dismissed" },
      { userId, jobId: applied, fit: 0.9, status: "applied" },
    ]);
    await t.db.insert(applications).values({ userId, jobId: started });
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("iota"), now: NOW });
    expect(stats.candidateIds).toEqual([fresh]);
  });

  it("returns nothing for a user with no enabled lane", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { enabled: false });
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("x"), now: NOW });
    expect(stats).toMatchObject({ considered: 0, saved: 0, items: [] });
  });
});

describe("buildShortlist: vector ranking", () => {
  it("orders candidates by cosine similarity to the profile and keeps only the nearest", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: ["Kappa Engineer"], locations: [] });
    const make = (embedText: string) => seedJob(t.db, { companyId, title: "Kappa Engineer", embedText, spec: baseSpec() });
    const best = await make("typescript react node services");
    const middle = await make("typescript react design");
    const weak = await make("typescript cooking");
    const none = await make("watercolour painting lessons");
    const profileEmbedding = profileVec("typescript react node services");

    const all = await buildShortlist(t.db, userId, { profileEmbedding, now: NOW });
    expect(all.candidateIds).toEqual([best, middle, weak, none]);
    const top2 = await buildShortlist(t.db, userId, { profileEmbedding, now: NOW, candidates: 2 });
    expect(top2.candidateIds).toEqual([best, middle]);
  });
});

describe("buildShortlist: detailed fit, gates and saving", () => {
  let seq = 0;
  async function setup(workAuth: Record<string, unknown> = {}) {
    const word = `Lambda${"abcdefghijklmnop"[seq++]}`;
    const userId = await seedUser(t.db, { workAuth });
    const laneId = await seedLane(t.db, userId, { name: "Backend", titles: [`${word} Engineer`], locations: [], minFit: 0.5 });
    const backend = await seedPoint(t.db, userId, {
      title: "Backend Engineer", org: "Acme", start: "2020-01", skills: ["TypeScript", "Postgres"], text: "built typescript services on postgresql",
      scope: { teamSize: 5 }, metrics: { latency: "-30%" },
    });
    await seedPoint(t.db, userId, { title: "Platform Engineer", org: "Initech", start: "2018-01", end: "2019-12", skills: ["Docker", "Kubernetes"], text: "ran docker and kubernetes platform" });
    const job = (title: string, spec: ReturnType<typeof baseSpec>, over: Partial<Parameters<typeof seedJob>[1]> = {}) =>
      seedJob(t.db, { companyId, title: title.replace("Lambda", word), spec, embedText: `${word} engineer typescript postgresql services backend`, ...over });
    return { userId, laneId, backend, job, word };
  }

  it("scores each requirement, caps on must-haves, applies gates and the lane minimum, and saves the rest", async () => {
    const { userId, backend, job, word } = await setup({ US: { authorized: true, needsSponsorship: true } });
    const strong = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"], niceToHaves: ["Docker"], skills: [{ name: "PostgreSQL", level: "working", years: null, required: true }], yearsMin: 3 }));
    const capped = await job("Lambda Engineer, Systems", baseSpec({ mustHaves: ["Rust"], niceToHaves: ["TypeScript", "PostgreSQL", "Docker"], requirementWeights: { Rust: 1, TypeScript: 1, PostgreSQL: 1, Docker: 1 } }));
    const gated = await job("Lambda Engineer, Public", baseSpec({ mustHaves: ["TypeScript"], sponsorship: "no" }));
    const noSpec = await seedJob(t.db, { companyId, title: `${word} Engineer, New`, embedText: "lambda engineer" });

    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW });
    expect(stats.considered).toBe(4);
    expect(stats.withoutSpec).toBe(1);
    expect(noSpec).toBeTruthy();
    expect(stats.gated).toEqual([{ jobId: gated, reasons: ["This role does not offer visa sponsorship and you need it to work in US."] }]);
    expect(stats.belowMinFit).toBe(1);
    expect(stats.scored).toBe(2);
    expect(stats.saved).toBe(1);

    const rows = await rowsOf(userId);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.jobId).toBe(strong);
    expect(row.status).toBe("new");
    expect(row.fit).toBeGreaterThan(0.75);
    expect(row.reasons.length).toBeGreaterThanOrEqual(2);
    expect(row.reasons.length).toBeLessThanOrEqual(3);
    const fitMap = row.fitMap as Array<{ requirement: string; careerPointIds: string[]; score: number; evidence: string; note: string }>;
    for (const e of fitMap) expect(FitMapEntry.safeParse(e).success).toBe(true);
    const ts = fitMap.find((e) => e.requirement === "TypeScript")!;
    expect(ts).toMatchObject({ careerPointIds: [backend], evidence: "exact" });
    expect(ts.note).toMatch(/Backend Engineer at Acme/);
    // The listed skill "PostgreSQL" is scored as a requirement even though no text names it; Docker came from another job.
    expect(fitMap.map((e) => e.requirement)).toEqual(expect.arrayContaining(["TypeScript", "Docker", "PostgreSQL"]));
    expect(capped).toBeTruthy();
  });

  it("a low-fit job under a low minimum is saved with a capped fit", async () => {
    const { userId, laneId, job } = await setup();
    await t.db.execute(sql`UPDATE lanes SET min_fit = 0 WHERE id = ${laneId}`);
    const capped = await job("Lambda Engineer, Systems", baseSpec({ mustHaves: ["Rust"], niceToHaves: ["TypeScript", "PostgreSQL", "Docker"], requirementWeights: { Rust: 1, TypeScript: 1, PostgreSQL: 1, Docker: 1 } }));
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript postgresql"), now: NOW });
    expect(stats.saved).toBe(1);
    const [row] = await rowsOf(userId);
    expect(row!.jobId).toBe(capped);
    expect(row!.fit).toBeLessThanOrEqual(0.31);
    expect(row!.reasons).toContain("Gap: Rust");
  });

  it("keeps only the best `limit` rows, best first", async () => {
    const { userId, laneId, job } = await setup();
    await t.db.execute(sql`UPDATE lanes SET min_fit = 0 WHERE id = ${laneId}`);
    const good = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    const ok = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"], niceToHaves: ["Rust"] }));
    await job("Lambda Engineer", baseSpec({ mustHaves: ["Rust"] }));
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript"), now: NOW, limit: 2 });
    expect(stats.items.map((i) => i.jobId)).toEqual([good, ok]);
    expect(stats.items[0]!.fit).toBeGreaterThan(stats.items[1]!.fit);
    expect(await rowsOf(userId)).toHaveLength(2);
  });

  it("refreshes rows that are still new on a rebuild, and never brings back dismissed or applied ones", async () => {
    const { userId, job } = await setup();
    const a = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    const b = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    const c = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    const opts = { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW };
    expect((await buildShortlist(t.db, userId, opts)).saved).toBe(3);

    const set = (jobId: string, patch: Partial<typeof shortlist.$inferInsert>) =>
      t.db.update(shortlist).set(patch).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, jobId)));
    await set(a, { fit: 0.111, status: "dismissed", reasons: ["user said no"] });
    await set(b, { fit: 0.222, status: "applied" });
    await set(c, { fit: 0.333 });

    // The rebuild does not even consider a and b; c is refreshed back to its real fit.
    const again = await buildShortlist(t.db, userId, opts);
    expect(again.candidateIds).toEqual([c]);
    const byJob = new Map((await rowsOf(userId)).map((r) => [r.jobId, r]));
    expect(byJob.get(a)).toMatchObject({ fit: 0.111, status: "dismissed", reasons: ["user said no"] });
    expect(byJob.get(b)).toMatchObject({ fit: 0.222, status: "applied" });
    expect(byJob.get(c)!.fit).toBeGreaterThan(0.7);
    expect(byJob.get(c)!.status).toBe("new");
  });

  it("a rebuild removes new rows that no longer pass the current lanes, gates or minimum fit, and keeps the rest", async () => {
    const { userId, laneId, job } = await setup({ US: { authorized: true, needsSponsorship: false, citizen: true } });
    const spec = baseSpec({ mustHaves: ["TypeScript"] });
    const best = await job("Lambda Engineer", spec);
    const second = await job("Lambda Engineer, Tools", spec);
    const citizens = await job("Lambda Engineer, Federal", baseSpec({ mustHaves: ["TypeScript"], citizenshipRequired: true }));
    const austin = await job("Lambda Engineer, Austin", spec, { location: "Austin, TX" });
    const opts = { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW };
    expect((await buildShortlist(t.db, userId, opts)).saved).toBe(4);

    // Rows the person dealt with are never touched; a row whose stored fit is under the lane minimum is stale.
    await t.db.update(shortlist).set({ status: "dismissed" }).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, austin)));
    // Skills the person lacks: it can never tie with the best job for this run's single row.
    const lowFit = await job("Lambda Engineer, Tools Two", baseSpec({ mustHaves: ["Haskell", "Erlang"] }));
    await saveShortlistRows(t.db, userId, [{ jobId: lowFit, fit: 0.3, fitMap: [], reasons: [] }]);
    await t.db.execute(sql`UPDATE profiles SET work_auth = ${JSON.stringify({ US: { authorized: true, needsSponsorship: false, citizen: false } })}::jsonb WHERE user_id = ${userId}`);
    await t.db.execute(sql`UPDATE lanes SET locations = ARRAY['San Francisco, CA']::text[] WHERE id = ${laneId}`);
    const austin2 = await job("Lambda Engineer, Austin Two", spec, { location: "Austin, TX" });
    await saveShortlistRows(t.db, userId, [{ jobId: austin2, fit: 0.9, fitMap: [], reasons: [] }]);

    // Only one row fits on the page now: the others are re-checked, not dropped for falling off it.
    await buildShortlist(t.db, userId, { ...opts, limit: 1 });
    const left = new Map((await rowsOf(userId)).map((r) => [r.jobId, r.status]));
    expect([...left.keys()].sort()).toEqual([best, second, austin].sort());
    expect(left.get(austin)).toBe("dismissed");
    expect(citizens && lowFit).toBeTruthy();
  });

  it("re-checks old rows against the lane minimum with the stored fit, so an outcome nudge never removes a row", async () => {
    const { userId, laneId, job } = await setup();
    await t.db.execute(sql`UPDATE lanes SET min_fit = 0.6 WHERE id = ${laneId}`);
    const best = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    // Neither is a candidate this run (no spec, no embedding), so both fall outside its rows and are re-checked.
    const nudged = await job("Lambda Engineer, Tools", baseSpec(), { spec: undefined, embedText: undefined });
    const plain = await job("Lambda Engineer, Infra", baseSpec(), { spec: undefined, embedText: undefined });
    // Stored fits are calibrated probabilities with the nudge already inside: the nudged row clears 0.6, the plain one does not.
    await saveShortlistRows(t.db, userId, [
      { jobId: nudged, fit: 0.61, fitMap: [], reasons: ["Fits", `${OUTCOME_REASON_PREFIX}0 of 4 data analysis applications led to a reply or interview, against 5 of 12 overall (-0.03 fit)`] },
      { jobId: plain, fit: 0.58, fitMap: [], reasons: ["Fits"] },
    ]);

    await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW });
    const left = (await rowsOf(userId)).map((r) => r.jobId);
    expect(left.sort()).toEqual([best, nudged].sort());
  });

  it("a rebuild removes a row the SQL filter lets through but the exact lane location rejects", async () => {
    const { userId, laneId, job } = await setup();
    await t.db.execute(sql`UPDATE lanes SET locations = ARRAY['Portland, OR']::text[] WHERE id = ${laneId}`);
    const oregon = await job("Lambda Engineer", baseSpec(), { location: "Portland, Oregon" });
    const maine = await job("Lambda Engineer, Tools", baseSpec(), { location: "Portland, ME" });
    await saveShortlistRows(t.db, userId, [{ jobId: maine, fit: 0.9, fitMap: [], reasons: [] }]);
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW });
    expect(stats.candidateIds).toEqual([oregon]);
    expect((await rowsOf(userId)).map((r) => r.jobId)).toEqual([oregon]);
  });

  it("saveShortlistRows itself leaves dismissed and applied rows alone even when asked to overwrite them", async () => {
    const userId = await seedUser(t.db);
    const mk = () => seedJob(t.db, { companyId, title: "Rho Engineer" });
    const [j1, j2, j3] = [await mk(), await mk(), await mk()];
    await t.db.insert(shortlist).values([
      { userId, jobId: j1, fit: 0.1, status: "dismissed", reasons: ["old"] },
      { userId, jobId: j2, fit: 0.2, status: "applied", reasons: ["old"] },
      { userId, jobId: j3, fit: 0.3, status: "new", reasons: ["old"] },
    ]);
    const saved = await saveShortlistRows(t.db, userId, [j1, j2, j3].map((jobId) => ({ jobId, fit: 0.99, fitMap: [], reasons: ["new"] })));
    expect(saved).toBe(1);
    const byJob = new Map((await rowsOf(userId)).map((r) => [r.jobId, r]));
    expect(byJob.get(j1)).toMatchObject({ fit: 0.1, status: "dismissed", reasons: ["old"] });
    expect(byJob.get(j2)).toMatchObject({ fit: 0.2, status: "applied", reasons: ["old"] });
    expect(byJob.get(j3)).toMatchObject({ fit: 0.99, status: "new", reasons: ["new"] });
  });

  it("makes no model call unless asked, then one budgeted call per top match", async () => {
    const { userId, job } = await setup();
    await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    await job("Lambda Engineer, Two", baseSpec({ mustHaves: ["TypeScript"] }));
    const fake = createFakeProvider({ chat: () => ({ line: "You have shipped TypeScript services at Acme." }) });
    setProvider(fake);
    const opts = { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW };

    await buildShortlist(t.db, userId, opts);
    expect(fake.calls.filter((c) => c.jsonSchema)).toHaveLength(0);

    await t.db.delete(shortlist).where(eq(shortlist.userId, userId));
    const stats = await buildShortlist(t.db, userId, { ...opts, explain: { top: 1 } });
    expect(fake.calls.filter((c) => c.jsonSchema)).toHaveLength(1);
    expect(fake.calls.find((c) => c.jsonSchema)!.model).toBe("gpt-4.1-mini");
    expect(stats.items[0]!.reasons[0]).toBe("You have shipped TypeScript services at Acme.");
    expect(stats.items[0]!.reasons.length).toBeLessThanOrEqual(3);
    expect(stats.items[1]!.reasons[0]).not.toMatch(/shipped/);
    const [saved] = await t.db.select().from(shortlist).where(and(eq(shortlist.userId, userId), eq(shortlist.jobId, stats.items[0]!.jobId)));
    expect(saved!.reasons[0]).toBe("You have shipped TypeScript services at Acme.");
  });

  it("keeps the Gap line when the explanation takes the first place", async () => {
    const { userId, job } = await setup();
    const gap = await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript", "PostgreSQL", "Rust"], requirementWeights: { TypeScript: 1, PostgreSQL: 1, Rust: 0.1 } }));
    setProvider(createFakeProvider({ chat: () => ({ line: "You have shipped TypeScript services at Acme." }) }));
    const opts = { profileEmbedding: profileVec("typescript postgresql backend services"), now: NOW };
    const plain = (await buildShortlist(t.db, userId, opts)).items.find((i) => i.jobId === gap)!;
    expect(plain.reasons).toHaveLength(3);
    expect(plain.reasons[2]).toBe("Gap: Rust");
    await t.db.delete(shortlist).where(eq(shortlist.userId, userId));
    const explained = (await buildShortlist(t.db, userId, { ...opts, explain: { top: 1 } })).items.find((i) => i.jobId === gap)!;
    expect(explained.reasons).toEqual(["You have shipped TypeScript services at Acme.", plain.reasons[0], "Gap: Rust"]);
  });

  it("falls back to the plain reasons when the model call fails", async () => {
    const { userId, job } = await setup();
    await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    setProvider({ name: "broken", chat: () => Promise.reject(new Error("boom")), embed: async (r) => ({ vectors: r.texts.map((x) => fakeEmbedding(x)), promptTokens: 1 }) });
    const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript"), now: NOW, explain: {} });
    expect(stats.saved).toBe(1);
    expect(stats.items[0]!.reasons[0]).toMatch(/^Strong evidence for TypeScript/);
  });
  it("logs one warn line when the explanation fails unexpectedly, and none when the AI service is unavailable", async () => {
    const { userId, job } = await setup();
    await job("Lambda Engineer", baseSpec({ mustHaves: ["TypeScript"] }));
    await job("Lambda Engineer, Two", baseSpec({ mustHaves: ["TypeScript"] }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const events = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("match.explain_failed"));
    const embedOk = async (r: { texts: string[] }) => ({ vectors: r.texts.map((x) => fakeEmbedding(x)), promptTokens: 1 });
    try {
      setProvider({ name: "buggy", chat: () => Promise.reject(new TypeError("x is undefined")), embed: embedOk });
      const stats = await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript"), now: NOW, explain: { top: 2 } });
      expect(stats.saved).toBe(2);
      expect(events()).toHaveLength(1);
      expect(JSON.parse(events()[0]!)).toMatchObject({ level: "warn", event: "match.explain_failed", error: "TypeError" });

      warn.mockClear();
      setProvider({ name: "down", chat: () => Promise.reject(new AiUnavailableError("server", 503)), embed: embedOk });
      expect((await buildShortlist(t.db, userId, { profileEmbedding: profileVec("typescript"), now: NOW, explain: { top: 2 } })).saved).toBe(2);
      expect(events()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("matchNewJobs", () => {
  it("only evaluates users whose lanes fit the new jobs and whose profile is close", async () => {
    const jobText = "sigma engineer typescript postgresql services backend";
    const pointOf = (userId: string) => seedPoint(t.db, userId, { title: "Backend Engineer", org: "Acme", start: "2021-01", skills: ["TypeScript", "PostgreSQL"], text: "built typescript services on postgresql" });

    const fits = await seedUser(t.db);
    await seedLane(t.db, fits, { titles: ["Sigma Engineer"], locations: ["San Francisco, CA"], minFit: 0.4 });
    await pointOf(fits);
    const wrongLane = await seedUser(t.db);
    await seedLane(t.db, wrongLane, { titles: ["Sigma Nurse"], locations: ["San Francisco, CA"] });
    await pointOf(wrongLane);
    const wrongCity = await seedUser(t.db);
    await seedLane(t.db, wrongCity, { titles: ["Sigma Engineer"], locations: ["London"] });
    await pointOf(wrongCity);
    const noProfile = await seedUser(t.db);
    await seedLane(t.db, noProfile, { titles: ["Sigma Engineer"], locations: ["San Francisco, CA"] });
    const disabled = await seedUser(t.db);
    await seedLane(t.db, disabled, { titles: ["Sigma Engineer"], locations: ["San Francisco, CA"], enabled: false });
    await pointOf(disabled);

    const spec = baseSpec({ mustHaves: ["TypeScript"], niceToHaves: ["PostgreSQL"] });
    const close = await seedJob(t.db, { companyId, title: "Sigma Engineer", spec, embedText: jobText });
    const far = await seedJob(t.db, { companyId, title: "Sigma Engineer, Marine", spec, embedText: "marine biology fieldwork diving" });
    const closed = await seedJob(t.db, { companyId, title: "Sigma Engineer", spec, embedText: jobText, closedAt: daysAgo(1) });

    const result = await matchNewJobs(t.db, [close, far, closed], { now: NOW });
    // Pairs: the fitting user with the two open jobs. Everyone else is not even looked at.
    expect(result.lanePairs).toBe(2);
    expect(result.usersEvaluated).toBe(1);
    expect(Object.keys(result.perUser)).toEqual([fits]);
    expect(result.pairsFitted).toBe(1);
    expect(result.saved).toBe(1);

    const rows = await rowsOf(fits);
    expect(rows.map((r) => r.jobId)).toEqual([close]);
    expect(rows[0]!.fit).toBeGreaterThan(0.7);
    for (const other of [wrongLane, wrongCity, noProfile, disabled]) expect(await rowsOf(other)).toEqual([]);

    // Running it again refreshes the same row and never duplicates it.
    expect((await matchNewJobs(t.db, [close], { now: NOW })).saved).toBe(1);
    expect(await rowsOf(fits)).toHaveLength(1);
  });

  it("honours a stricter similarity threshold, gates and dismissed rows", async () => {
    const userId = await seedUser(t.db, { workAuth: { US: { needsSponsorship: true } } });
    await seedLane(t.db, userId, { titles: ["Omega Engineer"], locations: [], minFit: 0.3 });
    await seedPoint(t.db, userId, { title: "Backend Engineer", start: "2021-01", skills: ["TypeScript"], text: "typescript services" });
    const text = "omega engineer typescript services";
    const ok = await seedJob(t.db, { companyId, title: "Omega Engineer", spec: baseSpec({ mustHaves: ["TypeScript"] }), embedText: text });
    const noSponsor = await seedJob(t.db, { companyId, title: "Omega Engineer", spec: baseSpec({ mustHaves: ["TypeScript"], sponsorship: "no" }), embedText: text });
    const dismissed = await seedJob(t.db, { companyId, title: "Omega Engineer", spec: baseSpec({ mustHaves: ["TypeScript"] }), embedText: text });
    await t.db.insert(shortlist).values({ userId, jobId: dismissed, fit: 0.5, status: "dismissed" });

    expect((await matchNewJobs(t.db, [ok], { now: NOW, minSimilarity: 0.99 })).saved).toBe(0);
    const r = await matchNewJobs(t.db, [ok, noSponsor, dismissed], { now: NOW });
    expect(r.lanePairs).toBe(2);
    expect(r.perUser[userId]!.gated.map((g) => g.jobId)).toEqual([noSponsor]);
    expect((await rowsOf(userId)).map((x) => [x.jobId, x.status]).sort()).toEqual([[dismissed, "dismissed"], [ok, "new"]].sort());
  });

  it("compares with graph's weighted profile vector, the one buildShortlist gets", async () => {
    const userId = await seedUser(t.db);
    await seedLane(t.db, userId, { titles: ["Kappa Engineer"], locations: [], minFit: 0.1 });
    const role = { title: "Backend Engineer", start: "2022-01", skills: ["TypeScript"], text: "built typescript services and apis for payments, owned the on-call rotation and the release process" };
    await seedPoint(t.db, userId, role);
    // Old, short and of a light kind: the weighted vector barely counts it, a plain mean would count it as much as the role.
    await seedPoint(t.db, userId, { kind: "education", title: "Marine Biology", start: "2004-09", end: "2008-06", text: "coral reef fieldwork" });
    const jobText = `${role.title} ${role.text} ${role.skills.join(" ")}`;
    const jobId = await seedJob(t.db, { companyId, title: "Kappa Engineer", spec: baseSpec({ mustHaves: ["TypeScript"] }), embedText: jobText });

    const weighted = (await profileEmbedding(t.db, userId, NOW))!;
    const expected = weighted.reduce((s, x, i) => s + x * fakeEmbedding(jobText)[i]!, 0);
    expect(expected).toBeGreaterThan(0.95);
    const result = await matchNewJobs(t.db, [jobId], { now: NOW, minSimilarity: 0.9 });
    expect(result.pairsFitted).toBe(1);
    expect(result.perUser[userId]!.items[0]!.similarity).toBeCloseTo(expected, 3);
  });

  it("does nothing for an empty batch", async () => {
    expect(await matchNewJobs(t.db, [], { now: NOW })).toMatchObject({ usersEvaluated: 0, lanePairs: 0, saved: 0 });
  });
});
