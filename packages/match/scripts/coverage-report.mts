/**
 * The coverage report: for the real job specs stored in the local database, what share of must-haves
 * resolves to a canonical skill node with the hand table alone, and what share with the imported
 * ontologies behind it (hand table first, ontology second). Read-only; prints the numbers the PR body
 * quotes and a few examples of what the ontologies newly cover.
 *
 *   PGLITE_DIR=data/pglite npx tsx packages/match/scripts/coverage-report.mts
 */
import { openPglite } from "@norinote/db";
import { coverageGain, coverageStats, coverageLine } from "../src/coverage.js";
import { DEFAULT_SKILL_MAP, PLAIN_SKILL_MAP, skillDisplayName } from "../src/skills.js";

const db = await openPglite(process.env.PGLITE_DIR || "data/pglite");
const rows = await db.query<{ spec: unknown; model: string; title: string }>(
  "select js.spec, js.model, j.title from job_specs js join jobs j on j.id = js.job_id",
);

type Spec = { mustHaves?: string[]; niceToHaves?: string[]; roleFamily?: string };
const samples: { text: string; family?: string }[] = [];
const modelCounts = new Map<string, number>();
for (const row of rows.rows) {
  modelCounts.set(row.model, (modelCounts.get(row.model) ?? 0) + 1);
  const spec = (typeof row.spec === "string" ? JSON.parse(row.spec) : row.spec) as Spec;
  for (const t of spec.mustHaves ?? []) if (t.trim()) samples.push({ text: t, family: spec.roleFamily || undefined });
}

const before = coverageStats(samples, PLAIN_SKILL_MAP);
const after = coverageStats(samples, DEFAULT_SKILL_MAP);
const gain = coverageGain(samples, PLAIN_SKILL_MAP, DEFAULT_SKILL_MAP);

console.log(`specs: ${rows.rows.length} (${[...modelCounts.entries()].map(([m, n]) => `${m}: ${n}`).join(", ")})`);
console.log(`must-haves sampled: ${samples.length}`);
console.log(`mapped, hand table only : ${coverageLine(before)}`);
console.log(`mapped, with ontology   : ${coverageLine(after)}`);
for (const [family, c] of Object.entries(after.byFamily)) {
  const b = before.byFamily[family] ?? { total: c.total, mapped: 0 };
  console.log(`  ${family.padEnd(24)} before ${coverageLine(b).padEnd(14)} after ${coverageLine(c)}`);
}
console.log(`\nnewly covered by the ontologies: ${coverageGain(samples, PLAIN_SKILL_MAP, DEFAULT_SKILL_MAP).size} of ${samples.length} must-haves`);
console.log("\nexamples of must-haves the ontologies newly cover:");
let shown = 0;
for (const [text, keys] of gain) {
  if (shown >= 12) break;
  console.log(`  "${text.slice(0, 90)}" -> ${keys.map((k) => skillDisplayName(k, DEFAULT_SKILL_MAP)).join(", ")}`);
  shown++;
}
process.exit(0);
