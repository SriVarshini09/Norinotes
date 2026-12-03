/**
 * Fresh US Rippling postings for scripts/eval/rippling-live.mts, read from the seeded Rippling boards
 * (packages/ingest/src/board-registry-discovered.ts) through the public board API the ingest connector uses. Postings
 * posted in the last 7 days, US location, at most 2 per company.
 *
 *   npx tsx scripts/eval/rippling-targets.mts [count=18] [out=rippling-targets.json]
 */
import { writeFileSync } from "node:fs";
import { getJson } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";
import { BOARD_REGISTRY } from "@norinote/ingest";

const target = Number(process.argv[2] ?? 18);
const outFile = process.argv[3] ?? "rippling-targets.json";
const cutoff = Date.now() - 7 * 86_400_000;

type RpItem = { uuid?: string; id?: string; name?: string; url?: string; workLocation?: { label?: string } | string };

async function main() {
  const boards = BOARD_REGISTRY.filter((b) => b.atsType === "rippling").map((b) => b.token);
  const picked: { company: string; url: string; title: string; location: string; ats: "rippling" }[] = [];
  const perCompany = new Map<string, number>();
  for (const co of boards) {
    if (picked.length >= target) break;
    let items: RpItem[] = [];
    try {
      const raw = await getJson<unknown>(`https://api.rippling.com/platform/api/ats/v1/board/${co}/jobs`, { timeoutMs: 30_000 });
      items = (Array.isArray(raw) ? raw : ((raw as { items?: unknown[] } | null)?.items ?? (raw as { jobs?: unknown[] } | null)?.jobs ?? [])) as RpItem[];
    } catch { continue; }
    const jobs = items.filter((j) => (j.uuid ?? j.id) && j.name);
    const fresh = jobs.filter((j) => {
      const label = typeof j.workLocation === "string" ? j.workLocation : j.workLocation?.label ?? "";
      return !!label && isUsPlace(label, false);
    });
    if (!fresh.length) continue;
    console.error(`${co}: ${jobs.length} open, ${fresh.length} fresh US`);
    for (const j of fresh.slice(0, 2)) {
      if (picked.length >= target) break;
      if ((perCompany.get(co) ?? 0) >= 2) break;
      perCompany.set(co, (perCompany.get(co) ?? 0) + 1);
      picked.push({
        company: co, title: j.name ?? "Untitled",
        location: typeof j.workLocation === "string" ? j.workLocation : j.workLocation?.label ?? "",
        url: j.url ?? `https://ats.rippling.com/${co}/jobs/${j.uuid ?? j.id}`, ats: "rippling",
      });
    }
  }
  writeFileSync(outFile, JSON.stringify(picked, null, 1));
  console.error(`picked ${picked.length} fresh US postings (cutoff ${new Date(cutoff).toISOString()})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
