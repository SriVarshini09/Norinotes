/**
 * Workable readiness: dry-fill fresh public Workable postings with the fictional applicant and measure what Nori can do.
 * Prepare and fill run for real; the run stops before submit: ALLOW_REAL_SUBMIT is forced off, dryRun is true, and submit
 * is never called.
 *
 *   npx tsx scripts/eval/workable-live.mts --targets workable-targets.json [--ids a,b] [--json scripts/eval/results/workable-live-run1.json]
 *
 * targets.json comes from scripts/eval/workable-targets.mts. The numbers: how many postings were fully handled (every
 * required field either filled by the plan and profile or correctly left to the person), how many required fields were
 * filled, what was left to the person (factual questions, never drafted), and any wrong fills (a value that is not the
 * profile's for a field the profile answers).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { workableDriver } from "@norinote/apply";
import { dryFill, openLiveRun, summarize, type Row, type Target } from "./lib/live.mts";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const targetsFile = opt("targets");
if (!targetsFile) { console.error("Pass --targets <targets.json>"); process.exit(2); }
const onlyIds = opt("ids")?.split(",");
const outJson = path.resolve(opt("json", "scripts/eval/results/workable-live-run1.json")!);
const targets = (JSON.parse(readFileSync(targetsFile, "utf8")) as Target[]).filter((t) => !onlyIds || onlyIds.includes(t.url));

async function main() {
  const run = await openLiveRun("workable");
  const rows: Row[] = [];
  try {
    for (const t of targets) {
      const r = await dryFill(run.db, run.userId, run.resumePath, run.pool, workableDriver, { ...t, ats: "workable" });
      rows.push(r);
      const flag = r.status === "filled" ? "filled" : r.needsUser ? `${r.status}(${r.needsUser.kind})` : r.status;
      console.log(`${t.company}: ${flag}, required ${r.filledRequired}/${r.required}, pending ${r.pending.length}${r.wrongFills.length ? `, WRONG FILLS ${r.wrongFills.length}` : ""}${r.error ? ` [${r.error.slice(0, 80)}]` : ""}`);
      for (const p of r.pending) console.log(`    person: ${p.slice(0, 100)}`);
      for (const w of r.wrongFills) console.log(`    wrong: ${w}`);
      for (const p of r.problems.slice(0, 4)) console.log(`    problem: ${p}`);
    }
  } finally {
    await run.close();
  }
  const summary = summarize(rows);
  mkdirSync(path.dirname(outJson), { recursive: true });
  writeFileSync(outJson, JSON.stringify({ at: new Date().toISOString(), summary, results: rows }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
}

main().catch((err) => { console.error(err); process.exit(1); });
