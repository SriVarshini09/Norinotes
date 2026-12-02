/**
 * Targets for scripts/eval/careers-site-live.mts: companies whose hiring runs on their own careers site (no ATS), as
 * `companies` rows with atsType "careers-site" in a local PGlite, through the same registry helper discovery uses
 * (ensureCareersSiteCompany, packages/ingest/src/careers-registry.ts).
 *
 * The list is hand-curated from public sources (a company's own careers pages, the hiring-without-whiteboards index)
 * and verified against the public pages: every URL was read once with the project's polite User-Agent on 1 Dec 2026,
 * and the list keeps sites that publish schema.org JobPosting JSON-LD or list their own job pages. Only companies' own
 * domains — never an aggregator, never LinkedIn/Indeed/Glassdoor, never a boards.greenhouse.io/embed/ address. What a
 * site actually yields is the live run's business: a site without JobPosting JSON-LD returns no postings, and that is
 * part of what the eval measures.
 *
 *   npx tsx scripts/eval/careers-site-targets.mts [out=careers-site-targets.json]
 */
import { writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { connect, migrate } from "@norinote/db";
import { ensureCareersSiteCompany } from "@norinote/ingest";

const pgliteDir = process.env.CAREERS_EVAL_PGLITE ?? path.join(os.tmpdir(), "norinote-careers-site-eval");
const out = process.argv[2] ?? "careers-site-targets.json";

/**
 * The curated candidates: name and the careers URL the registry token comes from. `careers-site-sites.json` holds the
 * wider pool (147 companies' own careers pages, curated from public company lists — the hiring-without-whiteboards
 * index among them — every candidate's own domain, ATS-hosted boards excluded, and each URL read once with the
 * project's polite User-Agent on 1 Dec 2026 to drop dead ends). What a site actually yields is the live run's business:
 * a site without JobPosting JSON-LD returns no postings, and that is part of what the eval measures.
 */
const VERIFIED: { company: string; url: string }[] = [
  { company: "Hinge Health", url: "https://www.hingehealth.com/careers" },
  { company: "Formidable", url: "https://www.formidable.com/careers" },
  { company: "Boeing", url: "https://jobs.boeing.com/" },
  { company: "Cleveland Clinic", url: "https://jobs.clevelandclinic.org/" },
  { company: "Johns Hopkins Medicine", url: "https://jobs.hopkinsmedicine.org/" },
  { company: "L3Harris", url: "https://careers.l3harris.com/" },
];

const hereDir = path.dirname(new URL(import.meta.url).pathname);
const POOL: { company: string; url: string }[] = (() => {
  try {
    const pool = JSON.parse(readFileSync(path.join(hereDir, "careers-site-sites.json"), "utf8")) as { company: string; url: string }[];
    const seen = new Set(pool.map((c) => new URL(c.url).hostname.replace(/^www\./, "")));
    const extra = VERIFIED.filter((c) => !seen.has(new URL(c.url).hostname.replace(/^www\./, "")));
    return [...extra, ...pool];
  } catch {
    return VERIFIED;
  }
})();

const handle = await connect({ pgliteDir });
await migrate(handle);
const picked: { company: string; token: string; domain: string | null }[] = [];
for (const c of POOL) {
  const row = await ensureCareersSiteCompany(handle.db, { url: c.url, name: c.company }).catch(() => null);
  if (!row) { console.error(`skipped ${c.company} (${c.url})`); continue; }
  picked.push({ company: row.name, token: row.token, domain: row.domain });
}
console.error(`${picked.length} careers-site companies in the local PGlite (${pgliteDir})`);
writeFileSync(out, JSON.stringify(picked, null, 1));
await handle.close();
