/**
 * Fresh US Ashby postings for scripts/eval/ashby-live.mts: the Ashby boards in BOARD_REGISTRY first, then the
 * open-ats-feed seed list in random order, read one at a time through the public posting API
 * (api.ashbyhq.com/posting-api/job-board, our User-Agent, robots.txt obeyed; jobs.ashbyhq.com/api/ is never called) with
 * 1.5 s between boards. Keeps postings published in the last 7 days whose location is US, at most 2 per company.
 *
 * --shuffle spreads the sample across the registry instead of taking its first boards.
 *
 *   npx tsx scripts/eval/ashby-targets.mts [count=34] [out=ashby-targets.json] [--shuffle]
 */
import { writeFileSync } from "node:fs";
import { BOARD_REGISTRY, getJson, parseOpenAtsFeed, USER_AGENT } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";

const FEED_URL = "https://raw.githubusercontent.com/veresk06/open-ats-feed/main/actor/data/companies.json";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const registry = BOARD_REGISTRY.filter((b) => b.atsType === "ashby").map((b) => ({ token: b.token, name: b.name }));
const feedRes = await fetch(FEED_URL, { headers: { "user-agent": USER_AGENT } });
const feed = parseOpenAtsFeed(await feedRes.json()).rows.filter((r) => r.atsType === "ashby").map((r) => ({ token: r.token, name: r.name }));
const seen = new Set<string>();
const dedupe = (list: { token: string; name: string }[]) => list.filter((t) => (seen.has(t.token.toLowerCase()) ? false : (seen.add(t.token.toLowerCase()), true)));
const reg = dedupe(registry);
console.error(`registry ${registry.length}, feed ${feed.length}, unique ${new Set([...registry, ...feed].map((t) => t.token.toLowerCase())).size}`);
const cutoff = Date.now() - 7 * 86_400_000;
type P = { id: string; title: string; location?: string; isRemote?: boolean; isListed?: boolean; publishedAt?: string; jobUrl?: string; applyUrl?: string; workplaceType?: string; address?: { postalAddress?: { addressCountry?: string; addressRegion?: string; addressLocality?: string } } };
const US_COUNTRY = /^(us|usa|united states|united states of america)$/i;
const picked: { company: string; token: string; id: string; title: string; location: string; createdAt: string; url: string }[] = [];
const target = Number(process.argv[2] ?? 34);
const shuffle = process.argv.includes("--shuffle");
const order = [...(shuffle ? [...reg].sort(() => Math.random() - 0.5) : reg), ...dedupe(feed).sort(() => Math.random() - 0.5)];
const done = new Set<string>();
let boardsTried = 0;
for (const t of order) {
  if (picked.length >= target) break;
  if (done.has(t.token.toLowerCase())) continue;
  done.add(t.token.toLowerCase());
  boardsTried++;
  let list: { jobs?: P[] } | null = null;
  try { list = await getJson<{ jobs?: P[] }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t.token)}`); } catch (e) { console.error(t.token, String(e).slice(0, 80)); }
  await sleep(1500);
  const jobs = (list?.jobs ?? []).filter((j) => j.isListed !== false);
  if (!jobs.length) continue;
  const fresh = jobs.filter((j) => (j.publishedAt ? Date.parse(j.publishedAt) : 0) >= cutoff && (j.jobUrl || j.applyUrl) &&
    (j.address?.postalAddress?.addressCountry ? US_COUNTRY.test(j.address.postalAddress.addressCountry) : isUsPlace(j.location ?? null, j.isRemote ?? false)));
  console.error(`${t.token}: ${jobs.length} open, ${fresh.length} fresh US`);
  for (const p of fresh.sort(() => Math.random() - 0.5).slice(0, 2)) {
    picked.push({ company: t.name, token: t.token, id: p.id, title: p.title, location: p.location ?? "", createdAt: p.publishedAt ?? "", url: p.jobUrl || p.applyUrl || "" });
  }
}
writeFileSync(process.argv[3] ?? "ashby-targets.json", JSON.stringify(picked.slice(0, target), null, 1));
console.error(`picked ${Math.min(picked.length, target)} from ${boardsTried} boards`);
