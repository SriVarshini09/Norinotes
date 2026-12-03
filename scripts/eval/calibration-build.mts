/**
 * Builds the fit-calibration fixture set (PRE-61, plans/scoring-upgrade.md Phase 1.1).
 *
 * For each sampled on-lane posting from the local registry copy, one small-model call writes a synthetic posting of the
 * same function and seniority (the repo is public, so no real posting text is stored), the real understand pipeline
 * (UNDERSTAND_SYSTEM + finalizeSpec, the spec v1 path) reads it, and a second call constructs three candidates — strong,
 * plausible, weak — as career-graph points grounded in the posting's own must-haves.
 *
 * Every pair's label is re-derived by a deterministic check that is deliberately simpler than the fit scorer: exact
 * canonical skill coverage (no relation ladder, no embeddings), years against the stated minimum, function family, and
 * level. Labels are therefore by construction, not by model judgement. Candidates whose check disagrees with their
 * intended class get one regeneration attempt; the check's verdict is the stored label either way, and postings that do
 * not land one candidate per class are dropped.
 *
 *   npx tsx scripts/eval/calibration-build.mts [--db <pglite dir>] [--count 100] [--budget 3]
 *        [--out scripts/eval/fixtures/calibration.json] [--seed 30]
 *
 * Postings are sampled stratified by function family and seniority band from lane-fitting registry jobs with a full
 * description. The synthetic postings keep the requirement shape of their source but are rewritten (fictional company,
 * new wording), so the committed set is fully synthetic. Spend is capped by the ledger in scripts/eval/lib/spend.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { connect, eq, jobs, companies, type Db } from "@norinote/db";
import {
  DEFAULT_SKILL_MAP, UNDERSTAND_SYSTEM, JobSpecModelOutput, canonicalSkill, finalizeSpec, findSkillsInText, jobLevelBand, levelFromYears,
  roleFamilyOf, seniorityFromTitle, titleMatches, unionYears, pointInterval, type EvidencePoint, type StoredJobSpec,
} from "@norinote/match";
import { complete, getProvider, setProvider } from "@norinote/ai";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };

const dbDir = path.resolve(opt("db", path.join(os.tmpdir(), "norinote-eval"))!);
const COUNT = Number(opt("count", "100"));
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "3"));
const outPath = path.resolve(root, opt("out", "scripts/eval/fixtures/calibration.json")!);
const SEED = Number(opt("seed", "30"));
const CONCURRENCY = 4;
/** Synthetic postings written per sampled source. */
const VARIANTS = 3;
const NOW = new Date("2026-12-03T12:00:00Z");
if (/norinote-cov\b/.test(dbDir)) throw new Error("Refusing to run on the original collection (norinote-cov). Copy it first.");
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", "calibration-build-spend.json"), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): the builder needs the real model.");
setProvider(instrumentProvider(real, ledger));

// ---- registry sample --------------------------------------------------------------------------------------------------

type Sampled = { id: string; title: string; company: string; location: string | null; remote: boolean; descriptionText: string; family: string; band: string };

/** Small seeded PRNG so a run with the same seed samples the same postings. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function samplePostings(db: Db): Promise<Sampled[]> {
  const profiles: Array<{ lanes: Array<{ titles: string[] }> }> = JSON.parse(readFileSync(path.join(here, "profiles.json"), "utf8"));
  const laneTitles = profiles.flatMap((p) => p.lanes.flatMap((l) => l.titles));
  const rows = await db
    .select({ id: jobs.id, title: jobs.title, location: jobs.location, remote: jobs.remote, descriptionText: jobs.descriptionText, company: companies.name })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId));
  const pool = new Map<string, Sampled>();
  for (const r of rows) {
    const text = r.descriptionText ?? "";
    if (text.length < 600 || text.length > 8000) continue;
    if (!laneTitles.some((t) => titleMatches(t, r.title))) continue;
    const family = roleFamilyOf(r.title);
    const seniority = seniorityFromTitle(r.title);
    const band = seniority && ["senior", "staff", "principal", "manager", "director", "executive"].includes(seniority) ? "senior_plus" : "mid_or_below";
    const key = `${r.company ?? ""}|${r.title}`;
    if (pool.has(key)) continue;
    pool.set(key, { id: r.id, title: r.title, company: r.company ?? "", location: r.location, remote: r.remote, descriptionText: text, family: family.family, band });
  }
  // Stratify: round-robin over family x band cells, seeded inside each cell.
  const cells = new Map<string, Sampled[]>();
  for (const s of pool.values()) {
    const k = `${s.family}|${s.band}`;
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(s);
  }
  const rng = mulberry32(SEED);
  for (const list of cells.values()) list.sort(() => rng() - 0.5);
  const order = [...cells.keys()].sort((a, b) => (cells.get(a)!.length > cells.get(b)!.length ? -1 : 1));
  const out: Sampled[] = [];
  let progress = true;
  while (out.length < COUNT && progress) {
    progress = false;
    for (const k of order) {
      const next = cells.get(k)!.shift();
      if (next) { out.push(next); progress = true; if (out.length >= COUNT) break; }
    }
  }
  return out;
}

// ---- synthetic posting ------------------------------------------------------------------------------------------------

const PostingDraft = z.object({
  title: z.string(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  remote: z.boolean().nullable(),
  description: z.string(),
});

const POSTING_SYSTEM = `You write a fictional job posting for a dataset. Given a real posting as inspiration, write a NEW posting for the same kind of role at the same seniority. Rules:
- Invent a company name (never the real one) and rewrite everything in your own words; do not reuse sentences from the source.
- Typical ATS style in markdown: an "About the role" paragraph, "What you'll do" bullets, a "Requirements" list with 4 to 7 hard requirements (at least one stating a number of years, e.g. "5+ years of ..."), a short "Nice to have" list (2 to 4 items), and a short boilerplate section ("What we offer" or "About us" with EEO line). Markdown headers and bullets are expected.
- US location (a real city and state), realistic hybrid/onsite/remote per the source.
- 500 to 2500 characters of body text. Nothing about real people. Reply with JSON only.`;

async function writePosting(s: Sampled, variant: number): Promise<z.infer<typeof PostingDraft>> {
  const change = variant === 0 ? "" : `\n\nThis is posting #${variant + 1} of several different ones for the dataset: different company, different product domain, and shifted emphasis${variant === 2 ? " (make one requirement a licence or certification; move the location to another US city; change the remote/hybrid mix)" : " (lean more on the nice-to-haves; a different city)"}. Same function and seniority as the source.`;
  const input = `Source posting (inspiration only, do not copy):\nTitle: ${s.title}\nCompany: ${s.company}\nLocation: ${s.location ?? "not stated"}${s.remote ? " (remote)" : ""}\n\n${s.descriptionText.slice(0, 3000)}${change}`;
  const res = await complete({ tier: "small", system: POSTING_SYSTEM, input, schema: PostingDraft, schemaName: "posting", strict: true });
  return res.output;
}

// ---- candidates -------------------------------------------------------------------------------------------------------

const PointDraft = z.object({
  kind: z.enum(["role", "project", "education", "certification"]),
  title: z.string(),
  org: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  text: z.string(),
  skills: z.array(z.string()),
  scope: z.object({ teamSize: z.number().nullable(), ownership: z.string().nullable() }).nullable(),
});

const CandidateDraft = z.object({ laneTitles: z.array(z.string()), points: z.array(PointDraft) });

const CANDIDATE_SYSTEM = `You construct one fictional candidate career history for a dataset. You are given a job spec (must-haves with weights, skills with years, seniority, role family) and precise instructions about which requirements to evidence and which to keep absent. Follow the evidence instructions exactly: they decide the dataset's labels.`;

const CANDIDATE_RULES = `Rules:
- 3 to 6 points: mostly roles, optionally one project, education or certification point when it would honestly help the label.
- Dates ISO "YYYY-MM" within the last 12 years, no future dates, an open role has endDate null. Realistic tenure (1.5 to 4 years per role; a contractor stint of 6 to 9 months is fine; at most one gap of 3 to 9 months and only where it does not change the label). Do not make candidates far more senior than the posting asks: total experience at most about two years beyond the spec's stated minimums.
- text: 1 to 3 sentences of what the person did, with one concrete number (users, %, scale). No people's names anywhere.
- skills: concrete tools and methods, exact names the spec uses where the label needs coverage.
- laneTitles: 2 to 4 job titles this candidate is realistically looking for.
Reply with JSON only.`;

/** One call per class, with the builder naming exactly which requirements to evidence and which to keep absent. */
function classInstruction(label: Label, spec: StoredJobSpec, omit: string[], variant: "low_coverage" | "wrong_function"): string {
  if (label === "strong") {
    return `Construct a realistic STRONG applicant for this exact posting. EVERY must-have is evidenced: each requirement's skill, or its own words, appear by name in some point's skills or text (phrase requirements like "strong communication" must appear nearly verbatim in a point's text), and the dates of the points covering a "N+ years" requirement add up to at least N years. Total experience and level match or slightly exceed the posting. The most recent role title clearly names the spec's role family ('${spec.roleFamily}'). laneTitles target this posting's lane.`;
  }
  if (label === "plausible") {
    return `Construct a realistic BORDERLINE applicant for this posting, same function, at most one level off the posting's seniority. Evidence must-haves normally EXCEPT these, which must not be evidenced anywhere (their skills and their own words appear in no point, and their years are not met): ${omit.map((t) => `"${t}"`).join("; ")}. The other must-haves are clearly evidenced by name and date. The most recent role title clearly names the spec's role family ("${spec.roleFamily}"). laneTitles target this posting's lane.`;
  }
  if (variant === "wrong_function") {
    return `Construct a realistic REJECTED applicant: a person from a DIFFERENT kind of role than the posting (an adjacent or unrelated function whose title and history clearly say another profession). They may share a skill or two by accident, but their career story is another kind of work. laneTitles target that other kind of role.`;
  }
  return `Construct a realistic REJECTED applicant for this posting, same general field but clearly short. Evidence ONLY this must-have (and no other): ${omit[0] ? `"${omit[0]}"` : "the least central one"}. Every other must-have's skills and its own words appear nowhere in the history, and their years are not met. The history is real and dated: a couple of roles in the field, honest scope, just not this job's requirements. The most recent role title clearly names the spec's role family ("${spec.roleFamily}"). laneTitles target a lane near this posting's.`;
}

async function writeCandidate(label: Label, spec: StoredJobSpec, title: string, omit: string[], variant: "low_coverage" | "wrong_function", feedback?: string): Promise<z.infer<typeof CandidateDraft>> {
  const input = `Posting title: ${title}\nSpec: ${JSON.stringify({ mustHaves: spec.mustHaves, niceToHaves: spec.niceToHaves, skills: spec.skills, seniority: spec.seniority, roleFamily: spec.roleFamily, yearsMin: spec.yearsMin })}\n\n${classInstruction(label, spec, omit, variant)}${feedback ? `\n\nIMPORTANT, fix this from the previous attempt: ${feedback}` : ""}\n\n${CANDIDATE_RULES}`;
  const res = await complete({ tier: "small", system: CANDIDATE_SYSTEM, input, schema: CandidateDraft, schemaName: "candidate", strict: true });
  return res.output;
}

// ---- deterministic labels ---------------------------------------------------------------------------------------------

type Label = "strong" | "plausible" | "weak";

/**
 * What one must-have asks for, as matchable seeds: canonical skills found in the requirement text plus every spec skill
 * whose name appears in the text (the spec's own vocabulary, e.g. "account management" for a phrase requirement). Each
 * seed keeps its canonical key and the raw lower-case name for text matching.
 */
function requirementSeeds(spec: StoredJobSpec): Array<{ text: string; seeds: Array<{ key: string; name: string }>; years: number | null }> {
  return spec.mustHaves.map((text) => {
    const lower = text.toLowerCase();
    const found = new Map<string, string>();
    for (const k of findSkillsInText(text, DEFAULT_SKILL_MAP)) found.set(k, k);
    for (const s of spec.skills) {
      const name = s.name.trim().toLowerCase();
      if (name.length >= 3 && lower.includes(name)) found.set(canonicalSkill(s.name, DEFAULT_SKILL_MAP), s.name.trim());
    }
    const seeds = [...found.entries()].map(([key, name]) => ({ key, name }));
    const years = /(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i.exec(text)?.[1];
    return { text, seeds, years: years ? Number(years) : null };
  });
}

function pointMatchesSeed(p: EvidencePoint, seed: { key: string; name: string }): boolean {
  return p.skills.map((s) => canonicalSkill(s, DEFAULT_SKILL_MAP)).includes(seed.key) || p.text.toLowerCase().includes(seed.name.toLowerCase());
}

function coveredYears(points: EvidencePoint[], seeds: Array<{ key: string; name: string }>): number {
  const intervals = points
    .filter((p) => seeds.some((seed) => pointMatchesSeed(p, seed)))
    .map((p) => pointInterval(p, NOW))
    .filter((i): i is [number, number] => i !== null);
  return unionYears(intervals);
}

const SIGNIFICANT = /\b[a-z]{4,}\b/g;

/**
 * The ground-truth check: share of must-haves whose seeds appear exactly in the candidate's points, the years each
 * covered must-have can show, the candidate's family against the spec's, and the level against the band. Independent of
 * the fit scorer on purpose: name matching only, no relation ladder, no embeddings, no weights. A requirement with no
 * seeds at all (a purely descriptive phrase) counts as covered when at least two of its significant words appear in the
 * candidate's point texts.
 */
function assessLabel(label: Label, points: EvidencePoint[], spec: StoredJobSpec, laneTitles: string[], title: string): { label: Label; covered: string[]; missing: string[]; note: string } {
  const reqs = requirementSeeds(spec);
  const covered: string[] = [];
  const missing: string[] = [];
  for (const r of reqs) {
    let namesCovered = false;
    if (r.seeds.length > 0) {
      namesCovered = r.seeds.some((seed) => points.some((p) => pointMatchesSeed(p, seed)));
    } else {
      const words = [...new Set([...r.text.toLowerCase().matchAll(SIGNIFICANT)].map((m) => m[0]!))]
        .filter((w) => !["years", "experience", "with", "ability", "abilities", "strong", "skills", "plus", "proven", "success", "equivalent", "related"].includes(w))
        .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
      const inWords = (p: EvidencePoint) => `${p.title} ${p.text}`.toLowerCase();
      namesCovered = words.length > 0 && words.filter((w) => points.some((p) => inWords(p).includes(w) || p.skills.join(" ").toLowerCase().includes(w))).length >= Math.min(2, words.length);
      if (!namesCovered && /bachelor|master|degree|diploma/i.test(r.text)) {
        namesCovered = points.some((p) => p.kind === "education" && /bachelor|master|b\.s\.|m\.s\.|\bba\b|\bbs\b|degree|diploma/i.test(`${p.title} ${p.text}`));
      }
    }
    const years = coveredYears(points, r.seeds);
    const totalRoleYears = unionYears(points.filter((p) => p.kind === "role").map((p) => pointInterval(p, NOW)).filter((i): i is [number, number] => i !== null));
    // A "5+ years of X" requirement is met when the seeded points show it, or the candidate's whole career in this
    // function is long enough while the skill is present — the same call a human labeler makes.
    const yearsOk = r.years == null || years >= r.years * 0.9 || totalRoleYears >= r.years * 0.9;
    (namesCovered && yearsOk ? covered : missing).push(r.text);
  }
  const share = reqs.length ? covered.length / reqs.length : 1;
  const family = roleFamilyOf(points.find((p) => p.kind === "role")?.title ?? "");
  const specFamily = roleFamilyOf(spec.roleFamily.replace(/_/g, " "));
  const sameFamily = family.family === specFamily.family || (family.family === "software_engineering" && specFamily.family === "software_engineering");
  const level = levelFromYears(unionYears(points.filter((p) => p.kind === "role").map((p) => pointInterval(p, NOW)).filter((i): i is [number, number] => i !== null)));
  const band = jobLevelBand(title, spec);
  const inBand = level >= band[0] - 1 && level <= band[1] + (band[1] <= 2 ? 2.5 : 1.5);

  const seededMissing = reqs.some((r) => r.seeds.length > 0 && missing.includes(r.text));
  let verdict: Label;
  if (!sameFamily || share < 0.5) verdict = "weak";
  else if (share >= 0.85 && !seededMissing && inBand) verdict = "strong";
  else if (share >= 0.5) verdict = "plausible";
  else verdict = "weak";
  return {
    label: verdict, covered, missing,
    note: `${Math.round(share * 100)}% of must-haves covered exactly, family ${sameFamily ? "matches" : "differs"} (${family.family} vs ${specFamily.family}), level ${level.toFixed(1)} vs band ${band.join("-")}`,
  };
}

function toPoints(raw: z.infer<typeof PointDraft>[]): EvidencePoint[] {
  let n = 0;
  return raw.map((p) => ({
    id: `p${n++}`, kind: p.kind, title: p.title, org: p.org, startDate: p.startDate, endDate: p.endDate,
    text: p.text, skills: p.skills.map((s) => s.trim()).filter(Boolean), scope: p.scope ?? {}, metrics: {}, embedding: null,
  }));
}

// ---- main -------------------------------------------------------------------------------------------------------------

type FixtureCandidate = { id: string; label: Label; laneTitles: string[]; points: EvidencePoint[]; labelBasis: { covered: string[]; missing: string[]; note: string } };
type FixturePosting = {
  id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
  sourceFamily: string; sourceBand: string; spec: StoredJobSpec; specModel: string; candidates: FixtureCandidate[];
};

const handle = await connect({ pgliteDir: dbDir });
try {
  const sampled = await samplePostings(handle.db);
  console.log(`sampled ${sampled.length} postings from ${dbDir}`);
  const postings: FixturePosting[] = [];
  const failures: string[] = [];
  let index = 0;

  async function buildOne(s: Sampled, variant: number): Promise<void> {
    const i = index++;
    try {
      const draft = await writePosting(s, variant);
      const description = draft.description.trim();
      const header = ["Title: " + draft.title, draft.company ? `Company: ${draft.company}` : "", `Location: ${draft.location ?? "not stated"}${draft.remote ? " (remote)" : ""}`].filter(Boolean).join("\n");
      const model = JobSpecModelOutput.parse((await complete({ tier: "small", system: UNDERSTAND_SYSTEM, input: `${header}\n\n${description}`, schema: JobSpecModelOutput, schemaName: "job_spec", strict: true })).output);
      const spec = finalizeSpec(model, { title: draft.title, location: draft.location, remote: draft.remote ?? false, descriptionText: description, companyName: draft.company });
      if (spec.mustHaves.length < 2) { failures.push(`${s.title}: spec has ${spec.mustHaves.length} must-haves`); return; }

      const reqs = requirementSeeds(spec);
      // What the constructed candidates must (not) evidence, decided by the builder so the labels stay mechanical.
      const seeded = reqs.filter((r) => r.seeds.length > 0);
      const plausibleOmit = seeded.slice().sort((a, b) => b.seeds.length - a.seeds.length).slice(0, reqs.length >= 6 ? 2 : 1).map((r) => r.text);
      const weakKeep = seeded.length > 0 ? seeded[seeded.length - 1]!.text : spec.mustHaves[spec.mustHaves.length - 1]!;
      const weakVariant: "low_coverage" | "wrong_function" = reqs.length < 3 || seeded.length === 0 ? "wrong_function" : (i % 2 === 0 ? "low_coverage" : "wrong_function");

      const built: Array<{ label: Label; laneTitles: string[]; points: EvidencePoint[]; realized: ReturnType<typeof assessLabel> }> = [];
      for (const label of ["strong", "plausible", "weak"] as const) {
        const omit = label === "plausible" ? plausibleOmit : label === "weak" ? [weakKeep] : [];
        let c = await writeCandidate(label, spec, draft.title, omit, weakVariant);
        let a = assessLabel(label, toPoints(c.points), spec, c.laneTitles, draft.title);
        if (a.label !== label) {
          const expectedCovered = label === "strong" ? spec.mustHaves : label === "plausible" ? spec.mustHaves.filter((t) => !plausibleOmit.includes(t)) : [weakKeep];
          const expectedAbsent = spec.mustHaves.filter((t) => !expectedCovered.includes(t));
          const why = `the checker read it as ${a.label} (${a.note}). For a ${label} candidate, exactly these must-haves must be evidenced by name and date: ${expectedCovered.join("; ")} — and these must not be evidenced anywhere: ${expectedAbsent.join("; ") || "none"}.`;
          c = await writeCandidate(label, spec, draft.title, omit, weakVariant, why);
          a = assessLabel(label, toPoints(c.points), spec, c.laneTitles, draft.title);
        }
        built.push({ label, laneTitles: c.laneTitles, points: toPoints(c.points), realized: a });
      }
      if (new Set(built.map((b) => b.realized.label)).size !== 3) {
        const detail = built.map((b) => `${b.realized.label}<-${b.label}: ${b.realized.note}; missing: ${b.realized.missing.slice(0, 3).join(" | ") || "none"}`).join(" ;; ");
        failures.push(`${draft.title}: collapsed [${detail}]`);
        return;
      }

      const fixture: FixturePosting = {
        id: `cal-${String(i + 1).padStart(3, "0")}`,
        title: draft.title, company: draft.company, location: draft.location, remote: draft.remote ?? false,
        descriptionText: description, sourceFamily: s.family, sourceBand: s.band,
        spec, specModel: "gpt-4.1-mini",
        candidates: built.map((b) => ({
          id: `cal-${String(i + 1).padStart(3, "0")}-${b.label}`, label: b.realized.label, laneTitles: b.laneTitles, points: b.points,
          labelBasis: { covered: b.realized.covered, missing: b.realized.missing, note: b.realized.note },
        })),
      };
      postings.push(fixture);
      console.log(`[${postings.length}/${COUNT}] ${fixture.id} ${draft.title} (${s.family}/${s.band}, ${spec.mustHaves.length} must-haves)`);
    } catch (e) {
      failures.push(`${s.title}: ${(e as Error).message.slice(0, 140)}`);
    }
  }

  const queue: Array<{ s: Sampled; variant: number }> = [];
  for (let v = 0; v < VARIANTS; v++) for (const s of sampled) queue.push({ s, variant: v });
  const attempted = { n: 0 };
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      if (postings.length >= COUNT) return;
      const next = queue.shift();
      if (!next) return;
      attempted.n += 1;
      await buildOne(next.s, next.variant);
    }
  }));

  mkdirSync(path.dirname(outPath), { recursive: true });
  const byLabel = (l: Label) => postings.reduce((n, p) => n + p.candidates.filter((c) => c.label === l).length, 0);
  const doc = {
    version: 1,
    generatedAt: new Date().toISOString(),
    generator: "scripts/eval/calibration-build.mts",
    seed: SEED,
    now: NOW.toISOString(),
    notes: "Fully synthetic (fictional postings and candidates, real understand pipeline for specs). Labels re-derived by the deterministic check in the builder; see labelBasis per candidate.",
    counts: { postings: postings.length, pairs: postings.length * 3, strong: byLabel("strong"), plausible: byLabel("plausible"), weak: byLabel("weak"), attempted: attempted.n, failed: failures.length },
    failures: failures.slice(0, 40),
    postings,
  };
  writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n");
  console.log(`wrote ${outPath}: ${postings.length} postings x 3 candidates`);
  console.log("labels:", doc.counts, "spend:", ledger.totalUsd().toFixed(3));
  if (failures.length) console.log("failures:", failures.length);
} finally {
  await handle.close();
}
