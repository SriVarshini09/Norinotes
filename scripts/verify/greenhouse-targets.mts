/**
 * Fresh US Greenhouse postings for scripts/eval/apply-live.mts --targets: the Greenhouse boards in BOARD_REGISTRY first, then the
 * open-ats-feed seed list in random order, read one at a time through the public boards API
 * (boards-api.greenhouse.io/v1/boards, getJson: our User-Agent, robots.txt and Crawl-delay obeyed) with 1.5 s between
 * boards. Keeps postings published in the last 7 days whose location is US, at most 2 per company.
 *
 *   npx tsx scripts/verify/greenhouse-targets.mts [count=34] [out=greenhouse-targets.json] [--shuffle]
 */
import { writeFileSync } from "node:fs";
import { BOARD_REGISTRY, getJson, parseOpenAtsFeed, USER_AGENT } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";

// This harness is dry-run only: it refuses to run with a real submission allowed, rather than switching it off.
if (process.env.ALLOW_REAL_SUBMIT) {
  console.error("Refusing to run: ALLOW_REAL_SUBMIT is set, and the verify harness never submits.");
  process.exit(2);
}

const FEED_URL = "https://raw.githubusercontent.com/veresk06/open-ats-feed/main/actor/data/companies.json";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const registry = BOARD_REGISTRY.filter((b) => b.atsType === "greenhouse").map((b) => ({ token: b.token, name: b.name }));
const feedRes = await fetch(FEED_URL, { headers: { "user-agent": USER_AGENT } });
const feed = parseOpenAtsFeed(await feedRes.json()).rows.filter((r) => r.atsType === "greenhouse").map((r) => ({ token: r.token, name: r.name }));
const seen = new Set<string>();
const dedupe = (list: { token: string; name: string }[]) => list.filter((t) => (seen.has(t.token.toLowerCase()) ? false : (seen.add(t.token.toLowerCase()), true)));
const reg = dedupe(registry);
console.error(`registry ${registry.length}, feed ${feed.length}, unique ${new Set([...registry, ...feed].map((t) => t.token.toLowerCase())).size}`);
const cutoff = Date.now() - 7 * 86_400_000;
type P = { id: number; title: string; absolute_url?: string; location?: { name?: string }; first_published?: string; updated_at?: string };
const picked: { company: string; token: string; id: string; title: string; location: string; createdAt: string; url: string }[] = [];
const target = Number(process.argv[2] ?? 34);
const shuffle = process.argv.includes("--shuffle");
const order = [...(shuffle ? [...reg].sort(() => Math.random() - 0.5) : reg), ...dedupe(feed).sort(() => Math.random() - 0.5)];
const done = new Set<string>();
for (const t of order) {
  if (picked.length >= target) break;
  if (done.has(t.token.toLowerCase())) continue;
  done.add(t.token.toLowerCase());
  let body: { jobs?: P[] } | null = null;
  try { body = await getJson<{ jobs?: P[] }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t.token)}/jobs`); } catch (e) { console.error(t.token, String(e).slice(0, 80)); }
  await sleep(1500);
  const list = body?.jobs;
  if (!Array.isArray(list)) continue;
  const fresh = list.filter((p) => {
    const at = Date.parse(p.first_published ?? p.updated_at ?? "");
    return Number.isFinite(at) && at >= cutoff && p.absolute_url && isUsPlace(p.location?.name ?? null, false);
  });
  console.error(`${t.token}: ${list.length} open, ${fresh.length} fresh US`);
  for (const p of fresh.sort(() => Math.random() - 0.5).slice(0, 2)) {
    picked.push({ company: t.name, token: t.token, id: String(p.id), title: p.title, location: p.location?.name ?? "", createdAt: new Date(p.first_published ?? p.updated_at!).toISOString(), url: p.absolute_url! });
  }
}
writeFileSync(process.argv[3] ?? "greenhouse-targets.json", JSON.stringify(picked.slice(0, target), null, 1));
console.error(`picked ${Math.min(picked.length, target)}`);
