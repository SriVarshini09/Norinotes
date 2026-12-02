import type { Connector, HttpOptions, ListResult, NormalizedJob } from "../types.js";
import { prettifyToken, REMOTE_RE, safeUrl } from "../util.js";
import { getFeed, mapLimit } from "./feed-kit.js";
import { parseJobPostingsJsonLd, type JobPostingFields } from "./jsonld.js";

/*
 * A connector for companies whose hiring runs entirely on their own careers site (no ATS) and that publish schema.org
 * `JobPosting` JSON-LD. This is the largest untapped job source by volume. There is no feed API: one listing page (the
 * token, the company's careers URL) is read for candidate job links and for `@graph` postings embedded on the page
 * itself, simple pagination is followed (?page=N, /page/N/), and each candidate job page is read and parsed with
 * jsonld.ts (shared with iCIMS). Everything goes through the polite layer (getFeed: robots.txt, our User-Agent,
 * Retry-After); links to other hosts are never followed, so LinkedIn/Indeed/Glassdoor links are never fetched either.
 *
 * Deliberately conservative: only job-looking paths on the site's own host are read, links and detail pages are capped
 * per read (100 links, 60 details, 20 listing pages), and a page without JobPosting JSON-LD yields nothing. A site
 * where no page carries JobPosting JSON-LD therefore returns no jobs rather than half-parsed ones; entry is through
 * the registry (`careers-registry.ts`), not URL parsing.
 */

/** Anchors followed per read for job pages. Kept low: each is a detail fetch on someone's own site. */
const MAX_LISTING_LINKS = 100;
/** Job pages fetched and parsed per read (the rest stay for a later read). */
const MAX_DETAILS = 60;
/** Listing pages (the token plus pagination) read per read. */
const MAX_PAGES = 20;
/** Detail fetches in flight to one site. Careers sites are ordinary websites: keep it low. */
const DETAIL_CONCURRENCY = 2;

/**
 * Paths that may be a job page, read as candidate links only — the page itself decides (it must carry JobPosting
 * JSON-LD). A keyword must be followed by a path segment (a slug), so section roots like `/careers` or `/jobs` alone
 * are not candidates.
 */
const JOB_PATH_RE = /(?:^|\/)(?:jobs?|careers?|positions?|openings?|vacanc(?:y|ies)|requisitions?|opportunities)\/[^/]+(?:\/|$)/i;

/**
 * Normalise a careers URL into the board token: lowercase host, https, no fragment, no query (tracking params dropped
 * with the rest of the query), no trailing slash. The token is the listing page `listJobs` reads and the company's
 * identity; www-versus-bare-host duplicates are handled at the registry by dedupe on the domain (`careers-registry.ts`).
 */
export function normaliseCareersToken(url: string): string | null {
  const u = safeUrl(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".")) return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `https://${host}${path}`;
}

/** True when two hosts are the same site (www optional). */
const sameHost = (a: string, b: string): boolean => a.replace(/^www\./, "") === b.replace(/^www\./, "");

/**
 * A URL reduced to its canonical identity: https, lowercase host, no query, no fragment, percent-decoded path without
 * a trailing slash. Used for the token, for candidate links and as `externalId`, so the same posting found twice (a
 * link and a listing-page `@graph` entry) collapses into one job, and `externalId` is globally unique under
 * (ats_type, external_id): one posting URL per site's host and path.
 */
function canonicalUrl(url: string, base?: string): string | null {
  const u = base ? safeUrl(new URL(url, base).toString()) : safeUrl(url);
  if (!u) return null;
  let path: string;
  try { path = decodeURIComponent(u.pathname); } catch { path = u.pathname; }
  return `https://${u.hostname.toLowerCase()}${path.replace(/\/+$/, "")}`;
}

/** The hostname of a token or URL; null when it is not one. */
const hostOf = (url: string): string | null => safeUrl(url)?.hostname.toLowerCase() ?? null;

/** The company name when nothing on the page says it: the host, prettified ("careers.acmeo.example" → "Careers Acmeo Example"). */
const prettifyHost = (host: string): string => prettifyToken(host.replace(/^www\./, "").replace(/\./g, " "));

/** Collect hrefs from `<a>` tags, resolved against the page. */
function collectAnchors(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = m[1] ?? m[2] ?? m[3];
    if (!href) continue;
    try { out.push(new URL(href, pageUrl).toString()); } catch { /* not a URL this page can resolve */ }
  }
  return out;
}

/** A `JobPosting`'s company name, skipping the placeholder values pages ship. */
const companyOf = (ld: JobPostingFields): string | null =>
  ld.companyName && !/^(unavailable|n\/a|null|undefined)$/i.test(ld.companyName) ? ld.companyName : null;

function toJob(token: string, company: string, ld: JobPostingFields, postingUrl: string): NormalizedJob {
  const location = ld.location;
  return {
    atsType: "careers-site",
    externalId: canonicalUrl(postingUrl) ?? postingUrl,
    companyName: company,
    companyToken: token,
    title: ld.title ?? "",
    location,
    remote: ld.remote === true || REMOTE_RE.test(location ?? ""),
    descriptionText: ld.descriptionText,
    applyUrl: postingUrl,
    postedAt: ld.postedAt,
  };
}

async function getHtml(url: string, http?: HttpOptions): Promise<{ status: number; body: string }> {
  const res = await getFeed(url, http, { accept: "text/html,application/xhtml+xml" });
  return { status: res.status, body: res.body };
}

/**
 * Read one careers site: the listing page (and simple pagination), then the candidate job pages. A 404 on the listing
 * page is `notFound` (the careers section or the site is gone); any other listing failure on the token page throws so
 * the poller retries, later page and detail failures only mark the read incomplete — jobs must never be closed on a
 * read that may have missed some. A 200 listing page with no job links and no embedded postings is an empty site
 * (complete), not "not found".
 */
async function readSite(token: string, http?: HttpOptions): Promise<ListResult> {
  const tokenHost = hostOf(token);
  if (!tokenHost) return { jobs: [], complete: true, notFound: true };

  const jobsById = new Map<string, NormalizedJob>();
  const companyFallback = prettifyHost(tokenHost);
  const company = { name: null as string | null };
  const queue = [token];
  const visited = new Set<string>();
  const links = new Map<string, string>(); // canonical job-page URL -> the URL to fetch
  let complete = true;

  for (let page = 0; queue.length > 0; page++) {
    if (page >= MAX_PAGES || links.size >= MAX_LISTING_LINKS) { complete = false; break; }
    const pageUrl = queue.shift() as string;
    if (visited.has(pageUrl)) continue;
    visited.add(pageUrl);

    let res: { status: number; body: string };
    try {
      res = await getHtml(pageUrl, http);
      if (res.status === 404 && pageUrl === token) return { jobs: [], complete: true, notFound: true };
      // A 404 on a later listing page is the end of the pagination, not a failure: the pages that exist were read.
      if (res.status === 404) break;
      if (res.status !== 200) throw new Error(`GET ${pageUrl} failed: ${res.status}`);
    } catch (err) {
      if (pageUrl === token) throw err;
      complete = false; // paging cut short: report what was read, never let the caller close jobs on it
      break;
    }

    // Postings the page already embeds (a `@graph` of JobPostings is common on modern careers pages): they need no
    // detail fetch, only a posting URL to identify them by.
    for (const ld of parseJobPostingsJsonLd(res.body, pageUrl)) {
      if (!ld.title || ld.closed) continue;
      const name = companyOf(ld);
      company.name = company.name ?? name;
      // A posting's own `url` may be relative ("/careers/x"): resolve it against the page before identifying it.
      const postingUrl = new URL(ld.applyUrl, pageUrl).toString();
      const id = canonicalUrl(postingUrl);
      if (!id) continue; // no posting URL: the job cannot be identified or re-read later
      jobsById.set(id, toJob(token, name ?? company.name ?? companyFallback, ld, postingUrl));
    }

    const anchors = collectAnchors(res.body, pageUrl);
    for (const anchor of anchors) {
      const u = safeUrl(anchor);
      if (!u) continue;
      if (!sameHost(u.hostname.toLowerCase(), tokenHost)) continue;
      if (!JOB_PATH_RE.test(u.pathname)) continue;
      const id = canonicalUrl(anchor);
      if (!id || jobsById.has(id) || links.has(id)) continue;
      if (links.size >= MAX_LISTING_LINKS) { complete = false; break; } // more job pages than this read may fetch
      links.set(id, anchor);
    }
    for (const anchor of anchors) {
      const u = safeUrl(anchor);
      if (!u || u.hostname.toLowerCase() !== tokenHost) continue;
      const m = u.pathname.match(/\/page\/(\d+)\/?$/) ?? u.searchParams.get("page")?.match(/^(\d+)$/);
      if (!m) continue;
      // Pagination pages are tracked on their full URL: the canonical form drops the query that often carries ?page=N.
      const next = canonicalUrl(anchor) === canonicalUrl(pageUrl) ? new URL(anchor, pageUrl).toString() : canonicalUrl(anchor);
      if (next && !visited.has(next) && !queue.includes(next)) queue.push(next);
    }
  }

  // Detail pages: only for links the listing did not already answer with an embedded posting.
  const pending = [...links.keys()].filter((id) => !jobsById.has(id));
  if (pending.length > MAX_DETAILS) complete = false;
  const lds = await mapLimit(pending.slice(0, MAX_DETAILS), DETAIL_CONCURRENCY, async (id) => {
    const url = links.get(id) as string;
    try {
      const res = await getHtml(url, http);
      if (res.status === 404) return null; // a stale link's page is gone; nothing was ever listed, so nothing to close
      if (res.status !== 200) { complete = false; return null; } // one unreadable job page makes the read incomplete
      const ld = parseJobPostingsJsonLd(res.body, url)[0];
      if (!ld) return null; // no JobPosting JSON-LD: not a job page, or not parseable; skip it
      const name = companyOf(ld);
      company.name = company.name ?? name;
      return { ld, name: name ?? company.name ?? companyFallback };
    } catch {
      complete = false;
      return null;
    }
  });
  for (let i = 0; i < pending.length && i < MAX_DETAILS; i++) {
    const got = lds[i];
    if (!got || !got.ld.title || got.ld.closed) continue; // closed (validThrough in the past) postings are skipped
    jobsById.set(pending[i] as string, toJob(token, got.name, got.ld, pending[i] as string));
  }

  return { jobs: [...jobsById.values()], complete };
}

/**
 * Careers sites: a company's own careers page, no ATS. `parseUrl` returns null always — a careers URL is not
 * recognisable generically (every company's site looks different, and a generic match would claim arbitrary web
 * links), so a site enters only through the registry (`careers-registry.ts`), never via `matchJobUrl`.
 */
export const careersSite: Connector = {
  atsType: "careers-site",
  capabilities: { maxConcurrencyPerHost: 2 },
  listJobs: (token, http) => readSite(token, http),
  async fetchJob(token, externalId, http) {
    const tokenHost = hostOf(token);
    const jobHost = hostOf(externalId);
    if (!tokenHost || !jobHost || !sameHost(tokenHost, jobHost)) return null;
    const res = await getHtml(externalId, http);
    if (res.status === 404) return null;
    if (res.status !== 200) throw new Error(`GET ${externalId} failed: ${res.status}`);
    const ld = parseJobPostingsJsonLd(res.body, externalId)[0];
    if (!ld?.title || ld.closed) return null;
    const company = companyOf(ld) ?? prettifyHost(tokenHost);
    return toJob(token, company, ld, externalId);
  },
  parseUrl() {
    return null;
  },
};
