/**
 * Workable readiness: dry-fill fresh public Workable postings with the fictional applicant and measure what Nori can do.
 * Prepare and fill run for real; the run stops before submit: ALLOW_REAL_SUBMIT is forced off, dryRun is true, and submit
 * is never called.
 *
 *   npx tsx scripts/eval/workable-targets.mts [count=18] [out=workable-targets.json]
 *
 * Fresh = posted in the last 7 days, US location, at most 2 per company, read from the seeded Workable boards
 * (packages/ingest/src/board-registry-discovered.ts) through the public widget API the ingest connector uses.
 */
import { writeFileSync } from "node:fs";
import { getJson, parseSeedCsv, USER_AGENT } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import { BOARD_REGISTRY } from "@norinote/ingest";

const target = Number(process.argv[2] ?? 18);
const outFile = process.argv[3] ?? "workable-targets.json";
const cutoff = Date.now() - 7 * 86_400_000;

type WkJob = { shortcode?: string; title?: string; url?: string; published_on?: string; locations?: { city?: string; country?: string; hidden?: boolean }[] };

/** The shared seed list: 4,700 Workable boards the ingest already imports for discovery. */
async function workableSeeds(): Promise<string[]> {
  try {
    const res = await fetch("https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies/workable.csv", { headers: { "user-agent": USER_AGENT } });
    if (!res.ok) return [];
    const { rows } = parseSeedCsv("workable", await res.text());
    return rows.map((r) => r.token).filter(Boolean).sort();
  } catch { return []; }
}

async function main() {
  const picked: { company: string; url: string; title: string; location: string; ats: "workable" }[] = [];
  const perCompany = new Map<string, number>();
  // The registry's boards first, then the shared seed list the ingest imports (kalil0321/ats-scrapers, MIT), in token
  // order so a run is reproducible.
  const registry = BOARD_REGISTRY.filter((b) => b.atsType === "workable").map((b) => b.token);
  const seeded = (await workableSeeds()).filter((t) => !registry.includes(t));
  const boards = [...registry, ...seeded];
  for (const co of boards) {
    if (picked.length >= target) break;
    let list: { jobs?: WkJob[] } | null = null;
    try { list = await getJson<{ jobs?: WkJob[] }>(`https://apply.workable.com/api/v1/widget/accounts/${co}?details=true`, { timeoutMs: 30_000 }); } catch { continue; }
    const jobs = (list?.jobs ?? []).filter((j) => j.shortcode && (j.published_on ? Date.parse(j.published_on) >= cutoff : true));
    const us = (j: WkJob) => (j.locations ?? []).filter((l) => !l.hidden).some((l) => isUsPlace(`${l.city ?? ""} ${l.country ?? ""}`, false));
    const fresh = jobs.filter(us);
    if (!fresh.length) continue;
    console.error(`${co}: ${jobs.length} open, ${fresh.length} fresh US`);
    for (const j of fresh.slice(0, 2)) {
      if (picked.length >= target) break;
      if ((perCompany.get(co) ?? 0) >= 2) break;
      perCompany.set(co, (perCompany.get(co) ?? 0) + 1);
      picked.push({
        company: co, title: j.title ?? "Untitled",
        location: (j.locations ?? []).map((l) => [l.city, l.country].filter(Boolean).join(", ")).join(" | "),
        url: `https://apply.workable.com/${co}/j/${j.shortcode!}`, ats: "workable",
      });
    }
  }
  writeFileSync(outFile, JSON.stringify(picked, null, 1));
  console.error(`picked ${picked.length} fresh US postings (cutoff ${new Date(cutoff).toISOString()})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
