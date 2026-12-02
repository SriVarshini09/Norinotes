import { companies, sql } from "@norinote/db";
import type { Db } from "@norinote/db";
import { hostKey } from "./hosts.js";
import { prettifyToken, safeUrl } from "./util.js";
import { normaliseCareersToken } from "./connectors/careers-site.js";

/*
 * Registry helpers for careers-site companies. Unlike ATS boards, many companies can run their hiring on their own
 * site, and the same company may be offered twice (www and bare host, /careers and /jobs), so a careers-site row is
 * only created when no `companies` row already owns that web domain — checked against `companies.domain` and the host
 * inside `companies.ats_token`. Its first consumer (discovery wiring) arrives in a follow-up PR; the unit test keeps
 * the dedupe logic honest meanwhile.
 */

/** The host without its leading `www.` — the web domain a company owns. */
const domainOf = (host: string): string => host.toLowerCase().trim().replace(/^www\./, "");

/** The host inside a registry token (a URL for careers-site, sometimes a plain host); null when it is not one. */
const hostInToken = (token: string): string | null => safeUrl(token)?.hostname.toLowerCase() ?? null;

/**
 * True when any `companies` row already carries this web domain, either in its own `domain` column or as the host of
 * its `ats_token` (a careers URL stored as a token, on any job system). Refusing on the token host keeps a company
 * that is already collected on an ATS from also being read as a careers site.
 */
export async function careersSiteDomainTaken(db: Db, domain: string): Promise<boolean> {
  const d = domainOf(domain);
  if (!d || !d.includes(".")) return false;
  const taken = await db.select({ id: companies.id }).from(companies)
    .where(sql`lower(${companies.domain}) = ${d} or lower(${companies.domain}) = ${"www." + d}`);
  if (taken.length) return true;
  const tokenRows = await db.select({ atsToken: companies.atsToken }).from(companies)
    .where(sql`${companies.atsToken} ilike ${`%${d}%`}`);
  for (const row of tokenRows) {
    const host = hostInToken(row.atsToken);
    if (host && domainOf(host) === d) return true;
  }
  return false;
}

export type CareersSiteCompany = {
  id: string;
  /** The normalised careers URL, the board token the connector reads. */
  token: string;
  name: string;
  domain: string | null;
  /** False when the row already existed (same job system and token), true when this call created it. */
  created: boolean;
};

export type EnsureCareersSiteInput = {
  /** The company's careers URL (any scheme, www or not); normalised into the token. */
  url: string;
  /** The company's name; falls back to the prettified host. */
  name?: string | null;
  /** The company's web domain; falls back to the URL's host without `www.`. */
  domain?: string | null;
};

/**
 * Create the `companies` row for a careers-site company, or return the existing one for the same URL. Returns null
 * when the URL is unusable as a token, or when `careersSiteDomainTaken` says another row already owns that domain.
 * The row starts as `candidate` (validated by its first poll, like every other board) at the default priority.
 */
export async function ensureCareersSiteCompany(db: Db, input: EnsureCareersSiteInput): Promise<CareersSiteCompany | null> {
  const token = normaliseCareersToken(input.url);
  if (!token) return null;
  const urlHost = hostInToken(token) as string;

  // The same careers URL is the same company: return its row before the domain check, which it would fail.
  const [existing] = await db.select({ id: companies.id, name: companies.name }).from(companies)
    .where(sql`${companies.atsType} = 'careers-site' and ${companies.atsToken} = ${token}`);
  const domain = input.domain ? domainOf(input.domain) : domainOf(urlHost);
  if (existing) return { id: existing.id, token, name: existing.name, domain, created: false };

  if (!domain || await careersSiteDomainTaken(db, domain)) return null;

  const name = input.name?.trim() || prettifyToken(urlHost.replace(/^www\./, "").replace(/\./g, " "));
  const [row] = await db.insert(companies).values({
    atsType: "careers-site",
    atsToken: token,
    name,
    domain,
    host: hostKey("careers-site", token),
    discoveredVia: "url",
    status: "candidate",
  }).onConflictDoNothing().returning({ id: companies.id, name: companies.name });
  if (!row) return null; // lost a concurrent insert of the same token; nothing to return
  return { id: row.id, token, name: row.name, domain, created: true };
}
