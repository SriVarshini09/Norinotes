/**
 * Hint feeds: free, public job APIs and partner lists that say which companies are hiring. Nothing an API feed says is
 * stored as a posting: only the company's name (and, when its own text names one, a board URL on an allowed system) is
 * kept. Every name still has to resolve to a live public board and be verified through the standard discovery pipeline
 * before the poller ever reads it, so postings always come from the employer's own feed.
 *
 * Sources and licences (detail in docs/job-collection.md, attribution kept with every name in `hint_companies.sources`):
 * - hint:job-board-aggregator: Riley-Dorrington/job-board-aggregator `data/{greenhouse,lever,ashby}_companies.json`,
 *   MIT (the repository licence). Slug lists only — every slug is a hint a live verification still has to confirm.
 * - hint:remotive: Remotive public API (`remotive.com/api/remote-jobs`). Free for developers; its terms ask for
 *   attribution when jobs are shown, and Nori shows nobody's job but an employer's. Unread for now: their robots.txt
 *   disallows /api/* for every agent, and robots.txt wins (the parser stays ready for the day it allows again).
 * - hint:remoteok: RemoteOK public API (`remoteok.com/api`). Same terms as Remotive's.
 * - hint:weworkremotely: We Work Remotely's public per-category RSS (`/categories/remote-programming-jobs.rss`).
 * - hint:jobicy: Jobicy public API (`jobicy.com/api/v2/remote-jobs`), free and credited.
 * - hint:arbeitnow: Arbeitnow job board API (`www.arbeitnow.com/api/job-board-api`), free tier.
 * - hint:muse: The Muse public API (`www.themuse.com/api/public/jobs`). Free; currently answers with a browser
 *   challenge, so the source reports an error until it answers plainly — no challenge solving, ever.
 * - hint:hn-whoishiring: the monthly "Ask HN: Who is hiring?" thread through HN's free Algolia API; the thread's
 *   first-line company names and board links are the hints. news.ycombinator.com itself is never requested.
 *
 * The free public job APIs are the second tier: slower to bear fruit than the slug lists (a name must still resolve to
 * a board), but they hear about companies the slug lists miss, every day.
 */
import type { AtsType } from "@norinote/shared";
import { and, eq, hintCompanies, isNull, lte, or, sql, type Db } from "@norinote/db";
import { isBlockedCompany } from "../blocklist.js";
import { matchJobUrl } from "../connectors/index.js";
import { getFeed } from "../connectors/feed-kit.js";
import { decodeEntities } from "../html.js";
import { getJson, RateLimitedError } from "../http.js";
import { companyNameKey, probeName } from "../discover.js";
import type { HttpOptions } from "../types.js";
import type { CandidateBoard, CandidateSource, SourceContext } from "./sources.js";
// sources.ts lists the hint sources defined here, so its own exports (loadCandidates, which also imports this module)
// are brought in at call time — a static import in both directions would make one side read the other's constants
// before they exist. workable-board.ts imports saveHintNames from here, same story.
const importSources = () => import("./sources.js");
const importDiscoveryWorkable = () => import("./workable-board.js");

/** A parsed hint feed: company names heard, and boards its own posting text names directly. */
export type ParsedHintFeed = { names: string[]; boards: CandidateBoard[] };

const RAW = "https://raw.githubusercontent.com";
export const AGGREGATOR_JSON_URLS: Record<string, string> = {
  greenhouse: `${RAW}/Riley-Dorrington/job-board-aggregator/main/data/greenhouse_companies.json`,
  lever: `${RAW}/Riley-Dorrington/job-board-aggregator/main/data/lever_companies.json`,
  ashby: `${RAW}/Riley-Dorrington/job-board-aggregator/main/data/ashby_companies.json`,
};

export const REMOTIVE_URL = "https://remotive.com/api/remote-jobs?limit=100";
export const REMOTEOK_URL = "https://remoteok.com/api";
export const WWR_URL = "https://weworkremotely.com/categories/remote-programming-jobs.rss";
export const JOBICY_URL = "https://jobicy.com/api/v2/remote-jobs?count=100";
export const ARBEITNOW_URL = "https://www.arbeitnow.com/api/job-board-api";
export const MUSE_URL = "https://www.themuse.com/api/public/jobs?category=engineering&per_page=100";
export const HN_STORY_URL = "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=3";
export const HN_COMMENTS_URL = (storyId: string) =>
  `https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_${encodeURIComponent(storyId)}&hitsPerPage=1000`;

/** A hint name is dropped unless it could plausibly be a company. The cap keeps one bad feed small. */
const NAME_CAP = 2000;
const cleanName = (raw: unknown): string | null => {
  const name = typeof raw === "string" ? raw.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() : "";
  return name.length >= 2 && name.length <= 120 && /[a-z]/i.test(name) ? name : null;
};

const LEGAL_SUFFIX = /\s(incorporated|inc|llc|ltd|limited|corp|corporation|co|gmbh|plc|ag|sa|bv|pty)$/i;

/** A feed hears "Beta Inc Ltd" and "Beta, Inc." on different days; the name stored is the employer, suffixes gone. */
const storedName = (name: string): string => {
  let n = name;
  for (let i = 0; i < 2; i++) {
    const stripped = n.replace(/[\s,.]+$/, "").replace(LEGAL_SUFFIX, "").replace(/[\s,.]+$/, "");
    if (!stripped || stripped.length < 2 || stripped === n) break;
    n = stripped;
  }
  return n;
};

/** Boards on allowed job systems named by URLs inside hint text (a posting link, an apply link). */
export function boardsFromText(...blobs: readonly string[]): CandidateBoard[] {
  const seen = new Map<string, CandidateBoard>();
  for (const blob of blobs) {
    if (!blob) continue;
    for (const m of decodeEntities(blob).matchAll(/https?:\/\/[^\s"'<>)(\\]+/gi)) {
      const hit = matchJobUrl(m[0]);
      if (!hit?.token) continue;
      const key = `${hit.connector.atsType}|${hit.token.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, { atsType: hit.connector.atsType, token: hit.token, name: null });
    }
    if (seen.size >= 50) break;
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------------------------------------------------------------
// Parsers: JSON and RSS text in, hint names and board URLs out. Pure, so tests run without the network.
// ---------------------------------------------------------------------------------------------------------------------

/** `{ jobs: [{ url, company_name, description, ... }] }`. */
export function parseRemotive(data: unknown): ParsedHintFeed {
  const jobs = (data as { jobs?: Record<string, unknown>[] } | null)?.jobs;
  return scanJobs(Array.isArray(jobs) ? jobs : [], (j) => cleanName(j.company_name), (j) => [j.description, j.url]);
}

/** An array whose first element is `{ legal }` and carries no job: entries without a company are skipped. */
export function parseRemoteOk(data: unknown): ParsedHintFeed {
  const jobs = (Array.isArray(data) ? data : []).filter(
    (j): j is Record<string, unknown> => Boolean(j) && typeof j === "object" && typeof (j as Record<string, unknown>).company === "string",
  );
  return scanJobs(jobs, (j) => cleanName(j.company), (j) => [j.description, j.url]);
}

/** `{ jobs: [{ companyName, jobDescription, url, ... }] }`. */
export function parseJobicy(data: unknown): ParsedHintFeed {
  const jobs = (data as { jobs?: Record<string, unknown>[] } | null)?.jobs;
  return scanJobs(Array.isArray(jobs) ? jobs : [], (j) => cleanName(j.companyName), (j) => [j.jobDescription, j.url]);
}

/** `{ data: [{ company_name, description, url, ... }] }`. */
export function parseArbeitnow(data: unknown): ParsedHintFeed {
  const jobs = (data as { data?: Record<string, unknown>[] } | null)?.data;
  return scanJobs(Array.isArray(jobs) ? jobs : [], (j) => cleanName(j.company_name), (j) => [j.description, j.url]);
}

/** `{ jobs: [{ company: { name }, contents, ... }] }`. */
export function parseMuse(data: unknown): ParsedHintFeed {
  const jobs = (data as { jobs?: Record<string, unknown>[] } | null)?.jobs;
  return scanJobs(
    Array.isArray(jobs) ? jobs : [],
    (j) => cleanName((j.company as { name?: unknown } | null | undefined)?.name),
    (j) => [j.contents],
  );
}

/** RSS 2.0: the title is `Company: Role` and the description carries the employer's own apply links. */
export function parseWwrRss(xml: string): ParsedHintFeed {
  const names = new Set<string>();
  const blobs: string[] = [];
  for (const item of xml.split("<item>").slice(1)) {
    const raw = item.split("</item>")[0] ?? "";
    const title = raw.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
    const name = cleanName(title.match(/^([^:]{1,80}):\s*\S/)?.[1]);
    if (name) names.add(name);
    blobs.push(raw);
  }
  return { names: [...names], boards: boardsFromText(...blobs) };
}

/**
 * The "Ask HN: Who is hiring?" thread: each top-level comment is one posting whose first line leads with the company
 * (`Company: Foo | Location | …`, or just `Foo | …`). A link to an allowed board is taken before the name, however
 * the line spells it.
 */
export function parseHnWhoishiring(story: unknown, comments: unknown): ParsedHintFeed {
  const hits = (comments as { hits?: { comment_text?: unknown }[] } | null)?.hits;
  const names = new Set<string>();
  const blobs: string[] = [];
  for (const c of (Array.isArray(hits) ? hits : []).slice(0, NAME_CAP)) {
    const body = String(c?.comment_text ?? "");
    if (!body) continue;
    blobs.push(body);
    const text = decodeEntities(body.replace(/<[^>]*>/g, " ")).trim();
    const first = text.split("|")[0]?.trim() ?? "";
    const afterCompany = /company[:\s]+(.{2,80})/i.exec(text)?.[1];
    // "https://acme.io | ..." is a link, not a name: drop a URL a company may trail on.
    const name = (afterCompany ?? first).replace(/\s*\(?https?:\/\/\S+\)?$/, "").trim();
    const cleaned = cleanName(name);
    if (cleaned) names.add(cleaned);
  }
  void story;
  return { names: [...names], boards: boardsFromText(...blobs) };
}

/** Walk a feed's posting objects once: the names it carries and the board URLs its own text names. */
function scanJobs(
  jobs: readonly Record<string, unknown>[],
  nameOf: (job: Record<string, unknown>) => string | null,
  blobsOf: (job: Record<string, unknown>) => unknown[],
): ParsedHintFeed {
  const names = new Set<string>();
  const blobs: string[] = [];
  for (const j of jobs.slice(0, NAME_CAP)) {
    const name = nameOf(j);
    if (name) names.add(name);
    blobs.push(...blobsOf(j).map((b) => String(b ?? "")));
  }
  return { names: [...names], boards: boardsFromText(...blobs) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Storing the names
// ---------------------------------------------------------------------------------------------------------------------

export type SaveHintNamesResult = { saved: number; known: number };

/**
 * File the names into `hint_companies`, one row per company name (`companyNameKey`): the source is added to `sources`
 * and `lastSeenAt` moves on every sighting; new facts (an origin the row did not have) top the row up. A `dead` name
 * stays dead, so a company that answers to nothing is never probed forever because a feed keeps repeating it.
 * Blocked names are skipped.
 */
export async function saveHintNames(db: Db, source: string, entries: readonly string[], now: Date, origin?: Record<string, unknown> | null): Promise<SaveHintNamesResult> {
  const rows = new Map<string, { name: string; origin: Record<string, unknown> | null }>();
  for (const entry of entries.slice(0, NAME_CAP)) {
    if (isBlockedCompany({ name: entry })) continue;
    const name = storedName(entry);
    const key = companyNameKey(name);
    if (!key || rows.has(key)) continue;
    rows.set(key, { name, origin: origin ?? null });
  }
  if (!rows.size) return { saved: 0, known: 0 };
  const values = [...rows.values()];
  const saved = new Set<string>();
  for (let i = 0; i < values.length; i += 100) {
    const chunk = values.slice(i, i + 100);
    const inserted = await db.insert(hintCompanies).values(chunk.map((v) => ({
      name: v.name, nameKey: companyNameKey(v.name), sources: [source], origin: v.origin, lastSeenAt: now,
    }))).onConflictDoUpdate({
      target: hintCompanies.nameKey,
      set: {
        sources: sql`case when ${source} = any(${hintCompanies.sources}) then ${hintCompanies.sources} else array_append(${hintCompanies.sources}, ${source}) end`,
        lastSeenAt: now,
        origin: sql`coalesce(${hintCompanies.origin}, excluded.origin)`,
      },
    }).returning({ id: hintCompanies.id, fresh: sql<boolean>`xmax = 0` });
    for (const row of inserted) if (row.fresh) saved.add(row.id);
  }
  return { saved: saved.size, known: values.length - saved.size };
}

// ---------------------------------------------------------------------------------------------------------------------
// The name feeds as candidate sources
// ---------------------------------------------------------------------------------------------------------------------

export type HintFeed = {
  id: string;
  licence: string;
  /** Null to read; otherwise why the feed stays unread, in plain words. */
  off?: () => string | null;
  read(ctx: Omit<SourceContext, "db">, http: HttpOptions | undefined): Promise<ParsedHintFeed>;
};

const jsonFeed = (url: string, parse: (data: unknown) => ParsedHintFeed): HintFeed["read"] =>
  async (ctx, http) => {
    const data = await getJson<unknown>(url, { ...http, fetch: ctx.fetch });
    if (data === null) throw new Error(`hint feed ${url} answered 404`);
    return parse(data);
  };

const REMOTIVE_FEED: HintFeed = {
  id: "hint:remotive",
  licence: "Remotive public API: free for developers; attribution asked when jobs are shown — Norinote shows none",
  // Remotive publishes the API for developers, but its robots.txt disallows /api/* for every agent. robots.txt wins
  // here: the feed stays unread until their robots allow it again (checked 2026-12-03).
  off: () => "remotive.com robots.txt disallows /api/* for every agent (checked 2026-12-03)",
  read: jsonFeed(REMOTIVE_URL, parseRemotive),
};

const REMOTEOK_FEED: HintFeed = {
  id: "hint:remoteok",
  licence: "RemoteOK public API: free for developers; jobs are never republished by Norinote",
  read: jsonFeed(REMOTEOK_URL, parseRemoteOk),
};

const JOBICY_FEED: HintFeed = {
  id: "hint:jobicy",
  licence: "Jobicy public API: free, credited; jobs are never republished by Norinote",
  read: jsonFeed(JOBICY_URL, parseJobicy),
};

const ARBEITNOW_FEED: HintFeed = {
  id: "hint:arbeitnow",
  licence: "Arbeitnow free job board API: attribution asked for display — Norinote displays none",
  read: jsonFeed(ARBEITNOW_URL, parseArbeitnow),
};

const MUSE_FEED: HintFeed = {
  id: "hint:muse",
  licence: "The Muse public API: free with attribution; jobs are never republished by Norinote",
  read: jsonFeed(MUSE_URL, parseMuse),
};

const WWR_FEED: HintFeed = {
  id: "hint:weworkremotely",
  licence: "We Work Remotely public RSS: free; jobs are never republished by Norinote",
  async read(ctx, http) {
    const res = await getFeed(WWR_URL, { ...http, fetch: ctx.fetch }, { accept: "application/rss+xml, application/xml, text/xml" });
    if (res.status === 404) throw new Error(`hint feed ${WWR_URL} answered 404`);
    if (res.status !== 200) throw new Error(`GET ${WWR_URL} failed: ${res.status}`);
    return parseWwrRss(res.body);
  },
};

const HN_FEED: HintFeed = {
  id: "hint:hn-whoishiring",
  licence: "Hacker News' monthly hiring thread through the free HN Algolia API",
  async read(ctx, http) {
    const story = await getJson<{ hits?: { objectID?: string; title?: string }[] }>(HN_STORY_URL, { ...http, fetch: ctx.fetch });
    const latest = story?.hits?.find((h) => typeof h.title === "string" && /who is hiring\?/i.test(h.title));
    if (!latest?.objectID) throw new Error("no 'Ask HN: Who is hiring?' story found");
    const comments = await getJson<unknown>(HN_COMMENTS_URL(latest.objectID), { ...http, fetch: ctx.fetch });
    return parseHnWhoishiring(latest, comments);
  },
};

/** The free public job APIs, in the order they are read. */
export const HINT_NAME_FEEDS: readonly HintFeed[] = [REMOTIVE_FEED, REMOTEOK_FEED, WWR_FEED, JOBICY_FEED, ARBEITNOW_FEED, MUSE_FEED, HN_FEED];

/** The hint sources for `CANDIDATE_SOURCES`: every name the feed carries is filed under the source's id. */
export const HINT_FEED_SOURCES: readonly CandidateSource[] = HINT_NAME_FEEDS.map((feed) => ({
  id: feed.id,
  licence: feed.licence,
  disabledReason: () => feed.off?.() ?? null,
  async list(ctx) {
    const parsed = await feed.read(ctx, { fetch: ctx.fetch });
    const namesSaved = ctx.db ? (await saveHintNames(ctx.db, feed.id, parsed.names, new Date())).saved : 0;
    return { boards: parsed.boards, namesSaved };
  },
}));

// ---------------------------------------------------------------------------------------------------------------------
// The aggregator's slug lists: hints with a plain shape, kept here next to the name feeds.
// ---------------------------------------------------------------------------------------------------------------------

/** Companies JSON of Riley-Dorrington/job-board-aggregator, per allowed system: an array of board slugs. */
export function parseAggregatorSlugs(text: string): CandidateBoard[] {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("aggregator slug file is not an array");
  const out: CandidateBoard[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const token = raw.trim();
    // A token of plain digits ("103644278") would be scraped junk; every slug is verified live before it is polled.
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(token) || /^\d+$/.test(token)) continue;
    out.push({ atsType: "greenhouse", token, name: null });
  }
  return out;
}

export const JOBBOARD_AGGREGATOR_SOURCE: CandidateSource = {
  id: "hint:job-board-aggregator",
  licence: "Riley-Dorrington/job-board-aggregator: MIT; slug lists are hints only and every board is verified live first",
  disabledReason: () => null,
  async list({ download }) {
    const out: CandidateBoard[] = [];
    for (const [atsType, url] of Object.entries(AGGREGATOR_JSON_URLS)) {
      const text = await download(url);
      if (text) out.push(...parseAggregatorSlugs(text).map((b) => ({ ...b, atsType: atsType as AtsType })));
      await new Promise((r) => setTimeout(r, 500));
    }
    return out;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Resolving the names
// ---------------------------------------------------------------------------------------------------------------------

export const HINT_ATTEMPTS_TO_DEAD = 5;

/** Wait between failed probes of one name: a day for the first two tries, then a week while it is still pending. */
export const hintRetryMs = (attempts: number): number => (attempts <= 2 ? 24 * 3_600_000 : 7 * 24 * 3_600_000);

export type HintResolveOptions = {
  /** Most names probed this run. Default 25. */
  limit?: number;
  /** Replaces the global fetch (tests). */
  fetch?: typeof fetch;
  /** Other request knobs (tests). */
  http?: Omit<HttpOptions, "fetch">;
  /** The clock. Default: the current time. */
  now?: () => Date;
};

export type HintResolveResult = {
  probed: number;
  /** Names that resolved to a new board candidate. */
  found: number;
  /** Names whose company is already in the registry. */
  known: number;
  /** Names that answered to nothing this run (they come back later). */
  failed: number;
  /** Names that ran out of attempts. */
  dead: number;
  /** False when names would still be due after this pass. */
  allResolved: boolean;
};

/**
 * Probe due hint names against the live public feeds, `limit` per run, one name at a time. A name that resolves to a
 * board becomes a `board_candidates` row through `loadCandidates` (dedupe, blocklist; verification happens later)
 * under the hint source's id, so the attribution travels with the board, and the name is `resolved` for good.
 * A name that answers to nothing gets `attempts++` and waits; after `HINT_ATTEMPTS_TO_DEAD` misses it is dead.
 * A Workable name with a customer-wide XML feed short code tries that first (one redirect instead of a guess).
 * A host that is rate limiting stops the pass instead of hammering; the rows are still due next run.
 */
export async function resolveHintNames(db: Db, opts: HintResolveOptions = {}): Promise<HintResolveResult> {
  const now = (opts.now ?? (() => new Date()))();
  const limit = opts.limit ?? 25;
  const due = await db.select().from(hintCompanies)
    .where(and(
      eq(hintCompanies.status, "pending"),
      or(isNull(hintCompanies.nextResolveAt), lte(hintCompanies.nextResolveAt, now)),
    ))
    .orderBy(hintCompanies.createdAt, hintCompanies.id)
    .limit(limit);
  const out: HintResolveResult = { probed: 0, found: 0, known: 0, failed: 0, dead: 0, allResolved: due.length < limit };
  const miss = async (row: typeof hintCompanies.$inferSelect, error: string): Promise<void> => {
    const attempts = row.attempts + 1;
    const dead = attempts >= HINT_ATTEMPTS_TO_DEAD;
    await db.update(hintCompanies).set({
      attempts, status: dead ? "dead" : "pending", error: error.slice(0, 200), nextResolveAt: new Date(now.getTime() + hintRetryMs(attempts)),
    }).where(eq(hintCompanies.id, row.id));
    if (dead) out.dead++; else out.failed++;
  };

  for (const row of due) {
    out.probed++;
    const source = row.sources[0] ?? "hint";
    const shortCode = typeof row.origin?.shortCode === "string" ? row.origin.shortCode : null;
    try {
      let slug: string | null = null;
      if (shortCode) {
        const { resolveWorkableSlug } = await importDiscoveryWorkable();
        try { slug = await resolveWorkableSlug(shortCode, { fetch: opts.fetch, ...opts.http }); } catch { slug = null; }
      }
      if (slug) {
        out.found += await admitHintBoards(db, [{ atsType: "workable", token: slug, name: row.name }], source);
      } else {
        const probe = await probeName(row.name, { db, preferSystems: row.origin?.system === "workable" ? ["workable"] : [], fetch: opts.fetch, http: opts.http });
        if (!probe) { await miss(row, "no public board on the allowed systems"); continue; }
        if (probe.kind === "known") {
          await db.update(hintCompanies).set({ status: "resolved", error: null, companyId: probe.companyId }).where(eq(hintCompanies.id, row.id));
          out.known++;
          continue;
        }
        out.found += await admitHintBoards(db, [{ atsType: probe.atsType, token: probe.token, name: probe.name }], source);
      }
      await db.update(hintCompanies).set({ status: "resolved", error: null }).where(eq(hintCompanies.id, row.id));
    } catch (err) {
      if (err instanceof RateLimitedError) { out.allResolved = false; break; }
      await miss(row, err instanceof Error ? err.message : String(err));
    }
  }
  return out;
}

/** Put a resolved board into `board_candidates` under the hint source's id, through the standard admission path. */
async function admitHintBoards(db: Db, boards: CandidateBoard[], source: string): Promise<number> {
  if (!boards.length) return 0;
  const { loadCandidates } = await importSources();
  const synthetic: CandidateSource = { id: source, licence: "hint", disabledReason: () => null, list: async () => boards };
  const [report] = await loadCandidates(db, [synthetic], { download: async () => null, env: {} });
  return report?.added ?? 0;
}
