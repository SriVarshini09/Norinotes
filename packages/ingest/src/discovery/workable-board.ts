/**
 * Workable's customer-wide XML feed (`https://www.workable.com/boards/workable.xml`, documented in Workable's help
 * centre as "Utilizing the XML job feed"): every posting Workable's customers publish on its public job board, in one
 * feed. The feed is 800+ MB today and updates daily, so it is read as a stream, not one string, and the reader keeps a
 * small sliding window (one posting's block alone can be a megabyte of CDATA).
 *
 * What it is good for, and the only thing this module does: registry hints. A Workable posting's URL is the short
 * form `apply.workable.com/j/{shortCode}`, which names no board — but following the short URL once names the account
 * slug (`301 → /{slug}/j/{shortCode}`). So the scan reduces the feed to company names with one short code each; a
 * bounded number are followed per run and become `hint:workable-board` board candidates that standard verification
 * must then confirm with the widget feed, the same read the poller makes. No posting is ever stored from this feed:
 * every job the catalog gets is read from the company's own board.
 */
import type { AtsType } from "@norinote/shared";
import { fetchWithRetry, obeyRobots, USER_AGENT } from "../http.js";
import type { HttpOptions } from "../types.js";
import { saveHintNames } from "./hints.js";
import type { CandidateBoard, CandidateSource } from "./sources.js";

export const WORKABLE_FEED_URL = "https://www.workable.com/boards/workable.xml";

export type WorkableFeedEntry = {
  company: string;
  shortCode: string;
  country: string | null;
};

/** At most this much of the feed is read (the real feed is 800+ MB); beyond it the feed changed shape and we stop. */
export const WORKABLE_FEED_MAX_BYTES = 1_500_000_000;
/** Companies collected from the feed per read. */
export const WORKABLE_FEED_MAX_COMPANIES = 20_000;
/** One posting may be a megabyte of CDATA; more than this without a closing tag means the stream is out of sync. */
const MAX_BUFFER_BYTES = 8_000_000;
/** The read is aborted after this long (the download alone took about 45 s in December 2026). */
export const WORKABLE_FEED_TIMEOUT_MS = 600_000;

/** One `<job> … </job>` block: the fields the hint needs. The feed uses CDATA throughout. */
function entryOf(block: string): WorkableFeedEntry | null {
  const field = (tag: string) => block.match(new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*?))\\s*</${tag}>`));
  const company = field("company");
  const url = field("url");
  const country = field("country");
  const name = (company?.[1] ?? company?.[2] ?? "").trim();
  const shortUrl = (url?.[1] ?? url?.[2] ?? "").trim();
  const shortCode = /https?:\/\/apply\.workable\.com\/j\/([A-Za-z0-9]+)/i.exec(shortUrl)?.[1] ?? null;
  if (!name || !shortCode) return null;
  const iso = (country?.[1] ?? country?.[2] ?? "").trim();
  return { company: name.replace(/\s+/g, " "), shortCode, country: iso || null };
}

/**
 * Stream the customer-wide XML feed and keep one entry per company: the first of its postings seen. The whole feed is
 * one `<source><job>…</job>…</source>` document; the scan window is the text between complete `</job>` closings.
 * Throws when the stream stalls or runs past `WORKABLE_FEED_MAX_BYTES`, so a half-read feed never becomes hints.
 */
export async function scanWorkableFeed(opts: { fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}): Promise<WorkableFeedEntry[]> {
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? WORKABLE_FEED_TIMEOUT_MS;
  await obeyRobots(WORKABLE_FEED_URL, doFetch, { fetch: doFetch, timeoutMs });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  const stopReader = (reader: ReadableStreamDefaultReader<Uint8Array>) => { void reader.cancel().catch(() => {}); };
  try {
    const res = await doFetch(WORKABLE_FEED_URL, { headers: { accept: "application/xml, text/xml", "user-agent": USER_AGENT }, signal: ctrl.signal });
    if (!res.ok) { void res.body?.cancel().catch(() => {}); throw new Error(`GET ${WORKABLE_FEED_URL} failed: ${res.status}`); }
    const reader = res.body?.getReader();
    if (!reader) throw new Error(`GET ${WORKABLE_FEED_URL} had no body to stream`);
    const decoder = new TextDecoder("utf-8");
    const JOB_RE = /<job>([\s\S]*?)<\/job>/g;
    const byCompany = new Map<string, WorkableFeedEntry>();
    let buf = "";
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        bytes += value.byteLength;
        if (bytes > (opts.maxBytes ?? WORKABLE_FEED_MAX_BYTES)) { stopReader(reader); throw new Error("workable feed stream exceeded the read cap"); }
        buf += decoder.decode(value, { stream: true });
      }
      if (done) buf += decoder.decode();
      let lastEnd = 0;
      JOB_RE.lastIndex = 0;
      for (let m = JOB_RE.exec(buf); m; m = JOB_RE.exec(buf)) {
        lastEnd = m.index + m[0].length;
        const entry = entryOf(m[1] ?? "");
        if (!entry || byCompany.has(entry.company.toLowerCase())) continue;
        byCompany.set(entry.company.toLowerCase(), entry);
        if (byCompany.size >= WORKABLE_FEED_MAX_COMPANIES) break;
      }
      if (done || byCompany.size >= WORKABLE_FEED_MAX_COMPANIES) break;
      buf = lastEnd ? buf.slice(lastEnd) : buf;
      if (!lastEnd && buf.length > MAX_BUFFER_BYTES) { stopReader(reader); throw new Error("workable feed stream out of sync"); }
    }
    return [...byCompany.values()];
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw new Error(`GET ${WORKABLE_FEED_URL} timed out after ${timeoutMs}ms`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `https://apply.workable.com/j/{shortCode}`, followed once (`redirect: "manual"`, the target is never requested),
 * names the account slug in its location header. Null when there is no redirect or the slug does not look like one.
 */
export async function resolveWorkableSlug(shortCode: string, opts: { fetch?: typeof fetch } & Partial<HttpOptions> = {}): Promise<string | null> {
  const res = await fetchWithRetry(
    `https://apply.workable.com/j/${encodeURIComponent(shortCode)}`,
    { redirect: "manual", headers: { accept: "text/html" } },
    { timeoutMs: 15_000, ...opts },
  );
  void res.body?.cancel().catch(() => {});
  const location = res.headers.get("location");
  const m = location && /^https?:\/\/apply\.workable\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,99})\/j\//i.exec(location);
  return m?.[1] ?? null;
}

/** Workable short codes followed per run of the hint source (a name probe remains the slower fallback). */
export const WORKABLE_RESOLVE_PER_RUN_DEFAULT = 25;

/**
 * The Workable customer-wide feed as a candidate source: stream the scan, file US (or country-unknown) companies as
 * hint names with `{ system: "workable", shortCode }` origin, follow a bounded number of short codes now, and return
 * the board candidates that come out of the redirects.
 */
export const workableBoardFeedSource: CandidateSource = {
  id: "hint:workable-board",
  licence: "Workable's own public XML feed of every customer board (Workable documents it): companies and slugs only",
  disabledReason: () => null,
  async list(ctx) {
    const raw = Number(ctx.env.HINTS_WORKABLE_RESOLVE);
    const limit = Number.isFinite(raw) && raw >= 0 ? Math.min(Math.round(raw), 200) : WORKABLE_RESOLVE_PER_RUN_DEFAULT;
    const entries = await scanWorkableFeed({ fetch: ctx.fetch });
    const boards: CandidateBoard[] = [];
    let namesSaved = 0;
    const now = new Date();
    for (const entry of entries) {
      if (!entry.country || entry.country.toUpperCase() === "US") {
        if (boards.length < limit) {
          const slug = await resolveWorkableSlug(entry.shortCode, { fetch: ctx.fetch }).catch(() => null);
          if (slug) boards.push({ atsType: "workable" as AtsType, token: slug, name: entry.company });
        }
        if (ctx.db) namesSaved += (await saveHintNames(ctx.db, "hint:workable-board", [entry.company], now, { system: "workable", shortCode: entry.shortCode })).saved;
      }
    }
    return { boards, namesSaved };
  },
};
