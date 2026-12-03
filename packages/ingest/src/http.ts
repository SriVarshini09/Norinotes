import type { AtsType } from "@norinote/shared";
import { hostKey } from "./hosts.js";
import {
  MAX_CRAWL_DELAY_MS, NO_ROBOTS, parseRobots, robotsAllows, ROBOTS_ERROR_TTL_MS, ROBOTS_TTL_MS, RobotsDisallowedError,
  RobotsUnavailableError, type Robots,
} from "./robots.js";
import type { HttpOptions } from "./types.js";

/** Per-attempt timeout for one request. */
export const FETCH_TIMEOUT_MS = 15_000;

/** Sent with every feed request, so the boards can see who is reading them and how to reach us. */
export const USER_AGENT = "NorinoteJobAgent/1.0 (+https://norinote.xyz)";

/**
 * Workable's own requests carry this instead of USER_AGENT: it throttles by user agent (it 429ed the shared one for
 * about 40 minutes mid-run while a browser UA kept working, and production ingest reads the same widget API), so its
 * reads — and, when its form driver lands, its fill traffic — are one distinguishable, honestly named client.
 */
export const WORKABLE_USER_AGENT = "NorinoteBot/1.0 (+https://norinote.xyz/bot)";

/** Total tries for one request (the first plus retries) when a board answers 429 or 503. */
export const MAX_ATTEMPTS = 3;
/** A server's Retry-After is honoured up to this long; a longer wait is not worth stalling a poll for. */
export const MAX_RETRY_AFTER_MS = 60_000;
const BACKOFF_BASE_MS = 1000;

/** How long a host that kept answering 429/503 without a Retry-After is left alone before we ask again. */
export const HOST_BACKOFF_MS = 10 * 60_000;
/** A host-level Retry-After is honoured up to this long; a longer refusal is re-probed after an hour. */
export const HOST_BACKOFF_MAX_MS = 60 * 60_000;

/** A board kept answering 429/503 through every retry. The poller backs the whole host off when it sees several. */
export class RateLimitedError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    readonly attempts: number,
    /** The host-level Retry-After the last refusal asked for (capped at HOST_BACKOFF_MAX_MS); null when it named none. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(`GET ${url} was refused with ${status} ${status === 429 ? "Too Many Requests" : "Service Unavailable"} on all ${attempts} attempts; giving up for now`);
    this.name = "RateLimitedError";
  }
  get host(): string { return new URL(this.url).hostname; }
}

/**
 * Parse a Retry-After header (delta-seconds or an HTTP date) into milliseconds, capped at `capMs` (MAX_RETRY_AFTER_MS).
 * Returns null when it is absent or unreadable, so the caller falls back to exponential backoff.
 */
export function parseRetryAfter(value: string | null | undefined, now = Date.now(), capMs: number = MAX_RETRY_AFTER_MS): number | null {
  const v = value?.trim();
  if (!v) return null;
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(v)) ms = Number(v) * 1000;
  else {
    const at = Date.parse(v);
    if (Number.isNaN(at)) return null;
    ms = at - now;
  }
  return Math.min(Math.max(ms, 0), capMs);
}

/** Exponential backoff with jitter: about 1 s after the first refusal, 2 s after the second, 4 s after the third. */
export function backoffMs(failedAttempts: number, random: () => number = Math.random): number {
  return Math.round(BACKOFF_BASE_MS * 2 ** (failedAttempts - 1) * (1 + 0.25 * random()));
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What one fetch function has learnt about each origin's robots.txt, and when the origin may be asked next (Crawl-delay). */
type RobotsState = {
  entries: Map<string, { at: number; value?: Robots; error?: Error }>;
  inFlight: Map<string, Promise<Robots>>;
  nextSlot: Map<string, number>;
};
/** Kept per fetch function and per user agent, so a test's mocked fetch never sees what the real one learnt (or another test's). */
const robotsStates = new WeakMap<typeof fetch, Map<string, RobotsState>>();

/** The robots.txt group a user agent reads as: the token before the slash, lowercased. */
const agentToken = (ua: string) => `${ua.split("/")[0] ?? ""}`.toLowerCase();

async function loadRobots(origin: string, doFetch: typeof fetch, timeoutMs: number, ua: string): Promise<Robots> {
  const url = `${origin}/robots.txt`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch(url, { headers: { "user-agent": ua, accept: "text/plain" }, signal: ctrl.signal });
    const drop = () => void res.body?.cancel().catch(() => {});
    if (res.status === 429 || res.status === 503) { drop(); throw new RateLimitedError(url, res.status, 1); }
    if (res.status >= 500) { drop(); throw new RobotsUnavailableError(origin, `HTTP ${res.status}`); }
    if (!res.ok || /html/i.test(res.headers.get("content-type") ?? "")) { drop(); return NO_ROBOTS; }
    return parseRobots((await res.text()).slice(0, 512 * 1024), agentToken(ua));
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new RobotsUnavailableError(origin, "timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read (once per origin and user agent, cached 6 h) and obey robots.txt before a request: a disallowed path throws
 * RobotsDisallowedError, an unreadable robots.txt RobotsUnavailableError, and a Crawl-delay spaces requests to the origin.
 */
export async function obeyRobots(url: string, doFetch: typeof fetch, opts: HttpOptions): Promise<void> {
  const u = new URL(url);
  const clock = opts.now ?? Date.now;
  const ua = opts.userAgent ?? USER_AGENT;
  let byUa = robotsStates.get(doFetch);
  if (!byUa) { byUa = new Map(); robotsStates.set(doFetch, byUa); }
  const key = `${ua} ${u.origin}`;
  let state = byUa.get(key);
  if (!state) { state = { entries: new Map(), inFlight: new Map(), nextSlot: new Map() }; byUa.set(key, state); }
  const { entries, inFlight, nextSlot } = state;

  let robots: Robots;
  const hit = entries.get(u.origin);
  if (hit && clock() - hit.at < (hit.error ? ROBOTS_ERROR_TTL_MS : ROBOTS_TTL_MS)) {
    if (hit.error) throw hit.error;
    robots = hit.value!;
  } else {
    let pending = inFlight.get(u.origin);
    if (!pending) {
      pending = loadRobots(u.origin, doFetch, opts.timeoutMs ?? FETCH_TIMEOUT_MS, ua).then(
        (value) => { entries.set(u.origin, { at: clock(), value }); return value; },
        (error: Error) => { entries.set(u.origin, { at: clock(), error }); throw error; },
      ).finally(() => inFlight.delete(u.origin));
      inFlight.set(u.origin, pending);
    }
    robots = await pending;
  }

  if (!robotsAllows(robots, u.pathname + u.search)) throw new RobotsDisallowedError(url);
  if (robots.delayMs > MAX_CRAWL_DELAY_MS) throw new RobotsDisallowedError(url, "robots.txt crawl-delay too long");
  if (robots.delayMs > 0) {
    const now = clock();
    const at = Math.max(now, nextSlot.get(u.origin) ?? 0);
    nextSlot.set(u.origin, at + robots.delayMs);
    if (at > now) await (opts.sleep ?? defaultSleep)(at - now);
  }
}

/**
 * fetch() that obeys robots.txt (see obeyRobots) with our User-Agent, a per-attempt timeout, and polite retries: a 429 or 503 is retried (honouring
 * Retry-After, else backing off 1 s, 2 s, 4 s with jitter) up to MAX_ATTEMPTS tries in all, then RateLimitedError.
 * Any other status, including every other 4xx, goes to `handle` at once. `handle` runs while the timeout is still
 * armed, so a body that stalls is cut off too.
 */
async function requestWithRetry<T>(url: string, init: RequestInit, opts: HttpOptions, handle: (res: Response) => Promise<T>): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const sleep = opts.sleep ?? defaultSleep;
  const doFetch = opts.fetch ?? fetch;
  const ua = opts.userAgent ?? USER_AGENT;
  for (let attempt = 1; ; attempt++) {
    await obeyRobots(url, doFetch, opts);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let refused: { status: number; asked: number | null };
    try {
      const res = await doFetch(url, {
        ...init,
        signal: ctrl.signal,
        headers: { accept: "application/json", "user-agent": ua, ...(init.headers ?? {}) },
      });
      if (res.status !== 429 && res.status !== 503) return await handle(res);
      // The within-request wait stays short (MAX_RETRY_AFTER_MS); the host-level back-off may honour a longer ask.
      refused = { status: res.status, asked: parseRetryAfter(res.headers.get("retry-after"), opts.now?.(), HOST_BACKOFF_MAX_MS) };
      void res.body?.cancel().catch(() => {});
    } catch (err) {
      if ((err as Error).name === "AbortError") throw new Error(`GET ${url} timed out after ${timeoutMs}ms`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
    if (attempt >= MAX_ATTEMPTS) throw new RateLimitedError(url, refused.status, attempt, refused.asked);
    await sleep(refused.asked === null ? backoffMs(attempt, opts.random) : Math.min(refused.asked, MAX_RETRY_AFTER_MS));
  }
}

/** fetch() with our User-Agent, a timeout and polite retries on 429/503 (see requestWithRetry). */
export function fetchWithRetry(url: string, init: RequestInit = {}, opts: HttpOptions = {}): Promise<Response> {
  return requestWithRetry(url, init, opts, async (res) => res);
}

/** GET JSON with a 15 s timeout and polite retries. Returns null on 404, throws on any other non-2xx. */
export function getJson<T>(url: string, opts: HttpOptions = {}): Promise<T | null> {
  return requestWithRetry<T | null>(url, {}, opts, async (res) => {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  });
}

/** What a conditional GET answered. `etag` is the validator to send next time (the ETag header). */
export type ConditionalJson<T> =
  | { status: "ok"; data: T; etag: string | null }
  | { status: "notModified"; etag: string | null }
  | { status: "notFound" };

/**
 * GET JSON with If-None-Match when a validator from the previous read is known: 304 is `notModified`, 404 is
 * `notFound`, any other non-2xx throws. Same retries and timeout as getJson.
 */
export function getJsonConditional<T>(url: string, opts: HttpOptions = {}, etag?: string | null): Promise<ConditionalJson<T>> {
  const headers: Record<string, string> = etag ? { "if-none-match": etag } : {};
  return requestWithRetry<ConditionalJson<T>>(url, { headers }, opts, async (res) => {
    const next = res.headers.get("etag");
    if (res.status === 304) { void res.body?.cancel().catch(() => {}); return { status: "notModified", etag: next ?? etag ?? null }; }
    if (res.status === 404) return { status: "notFound" };
    if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
    return { status: "ok", data: (await res.json()) as T, etag: next };
  });
}

/** The politeness host of a board (see hostKey); the system name for those without a known host. */
export const feedHost = (atsType: AtsType, token?: string | null): string => hostKey(atsType, token);

/**
 * Per-host memory of which feed hosts are refusing us. A board whose retries all ended in 429/503 counts as a strike
 * against its host; after `limit` strikes in a row the host is backed off (the caller skips its remaining boards,
 * which stay due and are tried again next time). A board that answers resets that host's streak.
 *
 * A refusal also starts a clock: a Retry-After the server named is honoured across poll cycles (up to
 * HOST_BACKOFF_MAX_MS), and a host that trips the strike limit without one is left alone for HOST_BACKOFF_MS.
 * `newCycle` clears the streaks a fresh cycle would otherwise inherit but leaves a cooldown that is still running.
 * Create one per worker and pass it to `pollBoard`.
 */
export class HostBackoff {
  private streak = new Map<string, number>();
  private off = new Set<string>();
  private until = new Map<string, number>();
  private clock: () => number;

  constructor(private readonly limit = 2, opts: { now?: () => number } = {}) {
    this.clock = opts.now ?? Date.now;
  }

  /** True while the host is backed off: a streak off, or under a cooldown that has not run out yet. */
  isBackedOff(host: string): boolean {
    const at = this.until.get(host);
    if (at !== undefined) {
      if (this.clock() < at) return true;
      this.until.delete(host);
    }
    return this.off.has(host);
  }

  /** Milliseconds until the host may be asked again under its cooldown; null when none is running. */
  cooldownMs(host: string): number | null {
    const at = this.until.get(host);
    if (at === undefined) return null;
    const left = at - this.clock();
    if (left <= 0) { this.until.delete(host); return null; }
    return left;
  }

  /** Record a rate-limited board. Returns true when this strike backs the host off. */
  rateLimited(host: string, retryAfterMs: number | null = null): boolean {
    const n = (this.streak.get(host) ?? 0) + 1;
    this.streak.set(host, n);
    // A Retry-After starts the cooldown at once (the server named a time); without one, the default starts when the
    // strike limit trips, so a lone refused board does not quiet a whole host on its own.
    if (retryAfterMs !== null || n >= this.limit) {
      const at = this.clock() + (retryAfterMs === null ? HOST_BACKOFF_MS : Math.min(Math.max(retryAfterMs, 0), HOST_BACKOFF_MAX_MS));
      if (at > (this.until.get(host) ?? 0)) this.until.set(host, at);
    }
    if (n >= this.limit && !this.off.has(host)) { this.off.add(host); return true; }
    return false;
  }

  /** Record a board that answered (any result other than rate limiting); the host is healthy again, so any cooldown ends. */
  ok(host: string): void {
    this.streak.set(host, 0);
    this.until.delete(host);
  }

  /** A new poll cycle: strike streaks and cycle-long offs reset; a Retry-After cooldown still ahead is kept. */
  newCycle(): void {
    this.streak.clear();
    this.off.clear();
    const now = this.clock();
    for (const [host, at] of this.until) if (at <= now) this.until.delete(host);
  }

  get backedOffHosts(): string[] {
    const now = this.clock();
    const hosts = new Set(this.off);
    for (const [host, at] of this.until) if (at > now) hosts.add(host);
    return [...hosts];
  }
}
