/**
 * Fresh US Workday postings for scripts/eval/workday-live.mts, read from the tenant list the ingest seeds carry
 * (kalil0321/ats-scrapers' `workday.csv`, MIT) and verified board by board.
 *
 * Workday's CXS list API sits behind Cloudflare: a plain fetch from a server gets 429 (it is how the ingest connector
 * reads boards from production, and it is kept that way). From this machine the readings are taken inside the browser the
 * eval already runs, exactly as a person's browser would: the tenant's own search page, then the public list API it calls.
 * Postings posted in the last 7 days, US, at most 2 per company.
 *
 *   npx tsx scripts/eval/workday-targets.mts [count=16] [out=workday-targets.json]
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { parseSeedCsv, USER_AGENT } from "@norinote/ingest";
import { isUsPlace } from "@norinote/shared";

const SEED_URL = "https://raw.githubusercontent.com/kalil0321/ats-scrapers/main/ats-companies/workday.csv";
const target = Number(process.argv[2] ?? 16);
const outFile = process.argv[3] ?? "workday-targets.json";
const cutoff = Date.now() - 7 * 86_400_000;
/** Workday writes "Posted Today", "Posted Yesterday", "Posted 3 Days Ago": a longer word before "days ago" is not three. */
const FRESH = /posted (today|yesterday)|posted [1-6] days? ago/i;

type Target = { company: string; tenant: string; wd: string; site: string; id: string; title: string; location: string; postedOn: string; url: string };

/** The seeded tenants: the same list `importSeeds` loads, in token order so a run is reproducible. */
async function tenants(): Promise<{ company: string; tenant: string; wd: string; site: string }[]> {
  const res = await fetch(SEED_URL, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`the seed list answered ${res.status}`);
  const { rows } = parseSeedCsv("workday", await res.text());
  const out: { company: string; tenant: string; wd: string; site: string }[] = [];
  for (const row of rows) {
    const [tenant, wd, site] = row.token.split("|");
    if (tenant && wd && site) out.push({ company: row.name, tenant, wd, site });
  }
  return out.sort((a, b) => a.wd.localeCompare(b.wd) || a.tenant.localeCompare(b.tenant));
}

type Posting = { title?: string; externalPath?: string; locationsText?: string; postedOn?: string };

async function main() {
  const list = await tenants();
  console.error(`${list.length} seeded Workday tenants`);
  const browser = await chromium.launch({ headless: true });
  const picked: Target[] = [];
  const perCompany = new Map<string, number>();
  try {
    for (const t of list) {
      if (picked.length >= target) break;
      const ctx = await browser.newContext({ userAgent: USER_AGENT, locale: "en-US" });
      const page = await ctx.newPage();
      try {
        await page.goto(`https://${t.tenant}.${t.wd}.myworkdayjobs.com/${t.site}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
        const res = await page.evaluate(async ({ tenant, site }) => {
          const r = await fetch(`/wday/cxs/${tenant}/${site}/jobs`, {
            method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" }),
          });
          return { status: r.status, json: r.ok ? await r.json() : null };
        }, { tenant: t.tenant, site: t.site }).catch(() => ({ status: 0, json: null }));
        const postings = ((res.json as { jobPostings?: Posting[] } | null)?.jobPostings ?? []);
        // A posting outside the US is skipped: the eval's applicant and answers are US only.
        const us = (loc: string | undefined) => !!loc && !/^[A-Z]{2},\s/.test(loc) && isUsPlace(loc, false);
        const fresh = postings.filter((p) => p.externalPath && FRESH.test(p.postedOn ?? "") && us(p.locationsText));
        console.error(`${t.tenant}: ${postings.length} open, ${fresh.length} fresh US`);
        for (const p of fresh.slice(0, 2)) {
          if (picked.length >= target) break;
          if ((perCompany.get(t.tenant) ?? 0) >= 2) break;
          perCompany.set(t.tenant, (perCompany.get(t.tenant) ?? 0) + 1);
          picked.push({
            company: t.company, tenant: t.tenant, wd: t.wd, site: t.site, id: p.externalPath!,
            title: p.title ?? "Untitled", location: p.locationsText ?? "", postedOn: p.postedOn ?? "",
            url: `https://${t.tenant}.${t.wd}.myworkdayjobs.com/${t.site}${p.externalPath}`,
          });
        }
      } catch (err) {
        console.error(t.tenant, String(err).slice(0, 100));
      } finally {
        await ctx.close();
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    await browser.close();
  }
  writeFileSync(outFile, JSON.stringify(picked, null, 1));
  console.error(`picked ${picked.length} posted in the last 7 days (cutoff ${new Date(cutoff).toISOString()})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
