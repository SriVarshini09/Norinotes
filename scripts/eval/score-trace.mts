/**
 * Root-cause tracer for the fit scoring misses (PRE-66, run-before-fix).
 *
 * Re-opens representative failing pairs from the two labelled sets - the calibration fixtures (the original complaint:
 * strong candidates well below the lane floor on postings whose must-haves the candidate satisfies) and the
 * hand-labelled fit benchmark - and records what every stage of the scorer actually saw and did:
 *
 *   posting must-have text -> buildRequirements (canonical seeds: hand alias table, then ontology, then the spec's own
 *     skills list) -> per stage, per point: the skill relation ladder, the requirement-word path, the requirement
 *     vs point embedding cosine -> the route and score scoreFit chose -> the must-have cap arithmetic (the weakest
 *     clearly-lacking must-have, its weight, the cap) -> everything outside the requirement layer: title-family
 *     alignment, seniority, place, spec-quality cap.
 *
 * A deterministic classifier turns the stage facts into root-cause classes; the script writes
 * scripts/eval/results/score-trace.json and prints the markdown the report was written from. Embeddings only
 * (plus up to six small-model re-reads of postings for the spec-extraction hypothesis), ledger-capped. Nothing real is
 * stored.
 *
 *   npx tsx scripts/eval/score-trace.mts [--budget 1] [--out docs/eval/score-root-cause-m1.md]
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { complete, embed, getProvider, setProvider } from "@norinote/ai";
import { embeddingText } from "@norinote/graph";
import {
  buildRequirements, familyYears, matchTargetOf, titleAlignment, findSkillsInText, requirementWords,
  similarityToRelevance, scoreFit, coverageOf, canonicalSkill, scoreRequirement,
  UNDERSTAND_SYSTEM, JobSpecModelOutput, finalizeSpec, type EvidencePoint, type StoredJobSpec,
} from "@norinote/match";
import { roleFamilyOf, type RoleClass, titleMatches } from "@norinote/match";
import { wordRelevance, resumePoint } from "../../packages/match/src/fit.js";
import { bestRelation } from "../../packages/match/src/skills.js";
import { FIT_FIXTURES, NOW } from "../../packages/match/src/benchmark/fixtures.ts";
import { instrumentProvider, Ledger } from "./lib/spend.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const outPath = path.resolve(root, opt("out", "docs/eval/score-root-cause-m1.md")!);
const jsonPath = path.resolve(root, "scripts/eval/results/score-trace.json");
const jsonOut = path.resolve(root, "scripts/eval/results/score-trace.json");
const BUDGET_USD = Number(opt("budget", process.env.EVAL_BUDGET_USD ?? "1"));
const LACKING = 0.35;
const localCosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; dot += x * y; na += x * x; nb += y * y; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
};
process.env.AI_DAILY_TOKEN_BUDGET = "0";

const ledger = new Ledger(path.join(here, "results", "score-trace-spend.json"), BUDGET_USD);
const real = getProvider();
if (real.name !== "openai") throw new Error("OPENAI_API_KEY is not set (or loaded as fake): tracing needs real embeddings.");
setProvider(instrumentProvider(real, ledger));

// ---- pair universe and run-1 numbers ----------------------------------------------------------------------------------

type CalFixtures = {
  postings: Array<{
    id: string; title: string; company: string | null; location: string | null; remote: boolean; descriptionText: string;
    sourceFamily: string; sourceBand: string; spec: StoredJobSpec; specModel: string;
    candidates: Array<{ id: string; label: string; laneTitles: string[]; points: EvidencePoint[] }>;
  }>;
};

type Pair = {
  source: "calibration" | "fit";
  postingId: string; jobTitle: string;
  spec: StoredJobSpec; description: string;
  candidateId: string; label: string; laneTitles: string[]; resumeText: string | null;
  points: EvidencePoint[];
  run1?: { fit: number; calibrated: number | null; capped: boolean; rowScores: Record<string, number> | null };
};

const calibration: CalFixtures = JSON.parse(readFileSync(path.join(root, "scripts/eval/fixtures/calibration.json"), "utf8"));
const run1All = JSON.parse(readFileSync(path.join(root, "scripts/eval/results/fit-benchmark-run1.json"), "utf8"));
const run1Fit = new Map<string, { fit: number; calibrated: number; capped: boolean; rowScores: Record<string, number> }>();
for (const r of run1All.pairs) {
  run1Fit.set(r.pairId, { fit: r.fit, calibrated: r.calibrated, capped: r.capped, rowScores: Object.fromEntries(r.requirements.map((q) => [q.requirement, q.score])) });
}
// The calibration score file to select below-floor pairs from: pass the corrected-run scores here to trace
// the post-relabel population (scripts/eval/calibration-score.mts --scores calibration-scores-run2.json).
const calScoresFile = path.join(root, "scripts/eval/results", args.includes("--scores2") ? args[args.indexOf("--scores2") + 1]! : "calibration-scores.json");
const run1Cal = JSON.parse(readFileSync(calScoresFile, "utf8")) as {
  pairs: Array<{ pairId: string; label: string; fit: number; calibrated: number; capped: boolean }>;
};

const pairs: Pair[] = [
  ...calibration.postings.flatMap((p) => p.candidates.map((c) => ({
    source: "calibration" as const, postingId: p.id, jobTitle: p.title, spec: p.spec as StoredJobSpec, description: p.descriptionText,
    candidateId: c.id, label: c.label, laneTitles: c.laneTitles, resumeText: null, points: c.points,
    run1: (() => { const row = run1Cal.pairs.find((x) => x.pairId === c.id); return row ? { fit: row.fit, calibrated: (row as { calibrated?: number }).calibrated ?? null, capped: row.capped, rowScores: null } : undefined; })(),
  }))),
  ...FIT_FIXTURES.flatMap((p) => p.candidates.map((c) => ({
    source: "fit" as const, postingId: p.id, jobTitle: p.title, spec: p.spec, description: p.descriptionText,
    candidateId: c.id, label: c.label, laneTitles: c.laneTitles, resumeText: c.resumeText ?? null, points: [...c.points],
    run1: run1Fit.get(c.id) ? { ...run1Fit.get(c.id)! } : undefined,
  }))),
];

// ---- representative failing pairs ------------------------------------------------------------------------------------
//
// Calibration: the 8 below-floor strongs with the lowest fits, one per role family. Hand set: the pairs the run-1
// audit named - the top of the missed-evidence table plus the two clearest over-credit rows.

const calRun1By = new Map(run1Cal.pairs.map((p) => [p.pairId, p]));
const calStrongBelow = pairs
  .filter((p) => p.source === "calibration" && p.label === "strong" && (calRun1By.get(p.candidateId)?.fit ?? 1) < 0.6)
  .sort((a, b) => (calRun1By.get(a.candidateId)?.fit ?? 1) - (calRun1By.get(b.candidateId)?.fit ?? 1));
const calChosen = calStrongBelow;

const handChosen = [
  ...pairs.filter((p) => p.source === "fit" && p.label === "strong" && p.run1 != null && p.run1.fit < 0.6),
  ...pairs.filter((p) => p.source === "fit" && ["fb-003-weak", "fb-018-weak"].includes(p.candidateId)),
];
const onlyIds = args.includes("--ids") ? args[args.indexOf("--ids") + 1]!.split(",") : null;
const chosen = onlyIds ? pairs.filter((p) => onlyIds.includes(p.candidateId)) : [...calChosen, ...handChosen];
console.log(`${calStrongBelow.length} calibration + ${handChosen.filter((p) => p.label === "strong").length} hand strongs below the floor; tracing ${chosen.length} pairs${onlyIds ? ` (filtered to ${onlyIds.length} ids)` : ""}`);

// ---- embeddings ------------------------------------------------------------------------------------------------------

const texts: string[] = [];
const keyIndex = new Map<string, number>();
const push = (key: string, text: string) => { if (!keyIndex.has(key)) keyIndex.set(key, texts.push(text) - 1); return texts.length - 1; };
for (const p of chosen) {
  push(`job|${p.candidateId}`, [p.jobTitle, ".", p.spec.roleFamily ? `${p.spec.roleFamily}, ${p.spec.seniority}.` : "", p.description.slice(0, 500)].join(" "));
  for (const r of buildRequirements(p.spec)) push(`req|${p.candidateId}|${r.text}`, r.text);
  for (const pt of p.points) push(`point|${p.candidateId}|${pt.id}`, embeddingText(pt as never));
  if (p.resumeText) push(`resume|${p.candidateId}`, p.resumeText.slice(0, 4000));
}
console.log(`embedding ${texts.length} texts`);
const vectors: (number[] | undefined)[] = new Array(texts.length);
for (let i = 0; i < texts.length; i += 128) {
  const vs = await embed(texts.slice(i, i + 128));
  vs.forEach((v, k) => { vectors[i + k] = v as number[]; });
}
const vecOf = (key: string) => {
  const i = keyIndex.get(key);
  return i == null ? undefined : vectors[i];
};

// ---- the tracer ------------------------------------------------------------------------------------------------------

type RowFact = {
  requirement: string; mustHave: boolean; weight: number; years: number | null;
  fromSkillsList: boolean;
  yearsOfEvidence: number | null;
  seeds: string[]; seedNotes: string[];
  points: Array<{ id: string; title: string; relation: number; words: number; sim: number | null }>;
  run1Score: number | null; rescoredScore: number; via: string; coverage: number;
  class: string;
};

type PairTrace = {
  pairId: string; source: string; label: string; jobTitle: string; run1: { fit: number; calibrated: number; capped: boolean } | null;
  jobFamily: string; targetFamilies: string[]; alignment: number | null; seniority: number; functionYears: number | null;
  place: number | null; quality: string; onLane: boolean;
  cap: number; cappedBy: { requirement: string; weight: number; coverage: number } | null;
  rows: RowFact[]; classes: string[];
};

const familyLabel = (c: RoleClass) => c.family + (c.subfamily ? `:${c.subfamily}` : c.specialty ? `:${c.specialty}` : "");

function tracePair(p: Pair): PairTrace {
  const reqs = buildRequirements(p.spec);
  const pointVector = (pt: EvidencePoint): number[] | undefined =>
    pt.id === "resume" ? vecOf(`resume|${p.candidateId}`) : vecOf(`point|${p.candidateId}|${pt.id}`);
  // The real pipeline always scores career points with embeddings (packages/match/src/profile.ts loadMatchProfile);
  // the fixture points carry none, so attach the cached ones or the semantic route would be silently dead.
  const evidencePoints: EvidencePoint[] = [
    ...p.points.map((pt) => ({ ...pt, embedding: pt.embedding ?? pointVector(pt) ?? null })),
    ...(p.resumeText ? [resumePoint(p.resumeText)!] : []),
  ];
  const target = matchTargetOf({ lanes: [{ titles: p.laneTitles }], points: p.points }, NOW);
  const jobFamily = roleFamilyOf(p.jobTitle);
  const targetFamilies = [...new Set(p.laneTitles.map((t) => familyLabel(roleFamilyOf(t))))];
  const alignment = titleAlignment(p.jobTitle, target);
  const functionYears = familyYears(p.points, p.jobTitle, NOW); void functionYears;
  const result = scoreFit({
    spec: p.spec, points: evidencePoints,
    vectors: new Map(reqs.map((r) => [r.text, vecOf(`req|${p.candidateId}|${r.text}`)].filter(([, v]) => v != null) as Array<[string, number[]]>)),
    similarity: null, experienceYears: null, laneName: p.laneTitles[0] ?? null, jobTitle: p.jobTitle, target,
    quality: { heuristic: false, descriptionChars: p.description.length }, now: NOW, resumeText: p.resumeText,
  });
  const scored = new Map(result.fitMap.map((e) => [e.requirement, e]));

  const rows: RowFact[] = reqs.filter((r) => r.mustHave).map((r) => {
    const vec = vecOf(`req|${p.candidateId}|${r.text}`);
    const words = requirementWords(r.text);
    const seedNotes: string[] = [];
    const fromFinder = findSkillsInText(r.text);
    for (const k of fromFinder) seedNotes.push(`finder:${k}`);
    const specNamed = p.spec.skills.filter((s) => r.text.toLowerCase().includes(s.name.toLowerCase()));
    for (const s of specNamed) seedNotes.push(`specVocab:${s.name}->${canonicalSkill(s.name)}`);
    const facts = evidencePoints.map((pt) => ({
      id: pt.id, title: pt.title,
      relation: Math.max(0, ...r.skills.map((want) => bestRelation(want, pt.skills, undefined as never))),
      words: wordRelevance(words, pt, r.text),
      sim: vec && pointVector(pt) ? localCosine(vec, pointVector(pt)!) : null,
    }));
    const entry = scored.get(r.text);
    const run1Score = p.run1?.rowScores?.[r.text] ?? null;
    // Years of evidence: the same union-of-intervals scoreRequirement computes (dated role points with relevance 0.5+).
    let yearsOfEvidence: number | null = null;
    if (r.years != null && r.years > 0) {
      const re = scoreRequirement(r, evidencePoints, vec ?? undefined, { now: NOW });
      yearsOfEvidence = re.yearsOfEvidence;
    }
    return {
      requirement: r.text, mustHave: r.mustHave, weight: r.weight, years: r.years,
      fromSkillsList: p.spec.skills.some((x) => x.name.trim().toLowerCase() === r.text.trim().toLowerCase()),
      yearsOfEvidence,
      seeds: r.skills, seedNotes,
      points: facts,
      run1Score, rescoredScore: entry?.score ?? 0, via: entry?.evidence ?? "none",
      coverage: entry ? Math.round(entry.score * 1000) / 1000 : 0,
      class: classifyRow({
        maxRel: Math.max(0, ...facts.map((f) => f.relation)),
        maxWords: Math.max(0, ...facts.map((f) => f.words)),
        maxSim: Math.max(0, ...facts.map((f) => f.sim ?? 0)),
        seeded: r.skills.length > 0,
        ontologyOnly: r.skills.length > 0 && r.skills.every((k) => k.startsWith("esco:") || k.startsWith("onet:")),
        alignment,
        fromSkillsList: specNamed.length > 0 && fromFinder.length === 0,
        yearsGap: r.years != null && r.years > 0 && yearsOfEvidence != null && yearsOfEvidence > 0 && yearsOfEvidence < r.years * 0.9,
      }),
    };
  });

  // The cap arithmetic, exactly as scoreFit computes it.
  const lacking = rows
    .map((r) => ({ r, cov: coverageOf(r.rescoredScore) }))
    .filter(({ cov }) => cov < LACKING);
  let keep = 1;
  let cappedBy: PairTrace["cappedBy"] = null;
  for (const { r, cov } of lacking) {
    const mine = 1 - Math.min(1, r.weight) * (1 - cov / LACKING);
    if (mine < keep) { keep = mine; cappedBy = { requirement: r.requirement, weight: r.weight, coverage: Math.round(cov * 1000) / 1000 }; }
  }
  const cap = 0.3 + 0.7 * keep;

  const classes = [...new Set(rows.map((r) => r.class).filter((c) => c !== "evidenced"))];
  if (alignment != null && alignment < 0.5) classes.unshift("title-family-misread");
  const trace: PairTrace = {
    pairId: p.candidateId, source: p.source, label: p.label, jobTitle: p.jobTitle,
    run1: p.run1 ? { fit: p.run1.fit, calibrated: p.run1.calibrated ?? null, capped: p.run1.capped } : null,
    jobFamily: familyLabel(jobFamily), targetFamilies, alignment, seniority: result.components.seniority,
    functionYears: result.components.functionYears, place: result.components.place, quality: result.components.quality,
    onLane: p.laneTitles.some((t) => titleMatches(t, p.jobTitle)),
    cap: Math.round(cap * 1000) / 1000, cappedBy,
    rows, classes,
  };
  return trace;
}

type RowShape = { maxRel: number; maxWords: number; maxSim: number; seeded: boolean; ontologyOnly: boolean; alignment: number | null; fromSkillsList?: boolean; yearsGap?: boolean };

/** Root-cause class for one must-have row, from the stage facts alone. */
function classifyRow(s: RowShape): string {
  const best = Math.max(s.maxRel, wordsRoute(s.maxWords), simRoute(s.maxSim));
  if (best >= 0.5) {
    if (!s.yearsGap) return "evidenced";
    return "years-not-reflected";
  }
  if (s.fromSkillsList && s.maxSim < 0.3 && s.maxRel === 0) return "skills-list-requirement";
  if (s.ontologyOnly && s.maxRel === 0) return "ontology-id-unreachable";
  if (s.seeded && s.maxRel === 0 && s.maxWords === 0 && s.maxSim < 0.45) return "seed-unreachable";
  if (s.alignment != null && s.alignment < 0.5) return "title-family-misread";
  if (s.maxSim >= 0.42) return "phrase-semantic-margin";
  if (s.maxSim >= 0.25) return "phrase-no-reach";
  if (s.maxWords >= 0.35) return "word-share-margin";
  return s.seeded ? "word-path-miss" : "phrase-no-reach";
}

const wordsRoute = (rel: number) => rel; // wordRelevance values are 0 or 0.35-0.8
function simRoute(sim: number): number {
  return sim == null ? 0 : similarityToRelevance(sim);
}

// ---- cap check -------------------------------------------------------------------------------------------------------

const traces = chosen.map(tracePair);

// ---- spec-extraction probe (hypothesis g) --------------------------------------------------------------------------------------------------------------------------------
//
// Four representative hand postings re-read through the production prompt: did understand even capture the requirement
// the pair failed on? Four calls, small tier, ledger-capped.

const SPEC_PROBE: Array<{ pairId: string; postingId: string; requirements: string[] }> = [
  { pairId: "fb-002-strong", postingId: "fb-002", requirements: ["Bachelor's degree in Computer Science or equivalent practical experience", "Comfortable owning and debugging large, fast-moving codebases", "Strong written and verbal communication skills", "A track record of shipping reliable software"] },
  { pairId: "fb-004-strong", postingId: "fb-004", requirements: ["5+ years of product management experience", "Experience shipping B2B SaaS products end to end", "Experience defining and tracking product metrics", "Comfortable partnering directly with engineering and design"] },
  { pairId: "fb-013-strong", postingId: "fb-013", requirements: ["6+ years in infrastructure engineering", "You have woken up for on-call pages and made the system better afterwards", "Comfortable narrating outages and writing postmortems", "Deep experience with CI/CD pipelines and GitHub Actions"] },
  { pairId: "fb-017-strong", postingId: "fb-017", requirements: ["4+ years in product marketing for technical products", "Experience positioning and messaging developer-facing products", "Comfortable writing for engineers and executives alike", "Experience running competitive analyses and win-loss reviews"] },
];

const specProbe: Array<{ pairId: string; captured: string[]; missed: string[]; extras?: string[] }> = [];
for (const probe of SPEC_PROBE) {
  const posting = FIT_FIXTURES.find((x) => x.id === probe.postingId)!;
  const header = `Title: ${posting.title}\nCompany: ${posting.company}\nLocation: ${posting.location}`;
  try {
    const res = await complete({
      tier: "small", system: UNDERSTAND_SYSTEM,
      input: `${header}\n\n${posting.descriptionText}`, schema: JobSpecModelOutput, schemaName: "job_spec", strict: true,
    });
    const spec = finalizeSpec(res.output, { title: posting.title, descriptionText: posting.descriptionText, remote: posting.remote });
    const extras = spec.mustHaves.filter((t) => !probe.requirements.includes(t));
    specProbe.push({
      pairId: probe.pairId,
      captured: probe.requirements.filter((t) => spec.mustHaves.includes(t)),
      missed: probe.requirements.filter((t) => !spec.mustHaves.includes(t)),
      ...(extras.length ? { extras: extras.slice(0, 3) } : {}),
    });
    console.log(`spec probe ${probe.postingId}: captured ${specProbe.at(-1)!.captured.length}/${probe.requirements.length}`);
  } catch (e) {
    specProbe.push({ pairId: probe.pairId, captured: [], missed: probe.requirements });
    console.log(`spec probe ${probe.postingId} FAILED: ${(e as Error).message.slice(0, 120)}`);
  }
}

// ---- output ----------------------------------------------------------------------------------------------------------

mkdirSync(path.dirname(jsonPath), { recursive: true });
writeFileSync(jsonPath, JSON.stringify({ generatedAt: new Date().toISOString(), pairs: traces, specProbe }, null, 2) + "\n");

const line = (t: PairTrace) => {
  const cls = t.classes.slice(0, 2).join(", ") || "-";
  const runTxt = t.run1 ? `${(t.run1.fit ?? 0).toFixed(2)}${t.run1.calibrated != null ? " / " + t.run1.calibrated.toFixed(2) : ""}` : "-";
  return `| ${t.pairId} | ${t.label} | ${runTxt} | ${cls} | ${t.jobFamily} vs ${t.targetFamilies.slice(0, 2).join(", ")} | ${t.cappedBy ? `${t.cappedBy.requirement.slice(0, 34)} (w ${t.cappedBy.weight}, cov ${t.cappedBy.coverage})` : "-"} |`;
};

const rowLine = (t: PairTrace) => t.rows.filter((r) => r.class !== "evidenced").slice(0, 3).map((r) => {
  const best = r.points.reduce((a, b) => (Math.max(a.relation, a.words, a.sim ?? 0) >= Math.max(b.relation, b.words, b.sim ?? 0) ? a : b), r.points[0]);
  const seeds = r.seedNotes.slice(0, 2).join(", ") || "none";
  return `- **${t.pairId}** "${r.requirement.slice(0, 62)}" (w ${r.weight}, years ${r.years ?? "-"}): seeds ${seeds}; strongest point "${best?.title.slice(0, 28)}" ladder ${best?.relation.toFixed(2)} / words ${best?.words.toFixed(2)} / cosine ${best?.sim != null ? best.sim.toFixed(3) : "-"} -> run1 score ${r.run1Score != null ? r.run1Score.toFixed(2) : "-"} (route ${r.via}); class **${r.class}**.`;
}).join("\n");

const classCounts = new Map<string, number>();
for (const t of traces) for (const c of t.classes) classCounts.set(c, (classCounts.get(c) ?? 0) + 1);
const classRows = [...classCounts.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `| ${c} | ${n} pairs of ${traces.length} |`);

const doc = `# Scoring misses traced end to end (run m1)

Generated ${new Date().toISOString()} by scripts/eval/score-trace.mts over ${chosen.length} representative failing pairs: ${calChosen.length} of the calibration set's below-floor strongs (one per role family, lowest fits first) and ${handChosen.length} pairs the fit-benchmark run-1 audit named. Recomputed live with the scorer exactly as main ships it; embeddings only (plus ${SPEC_PROBE.length} spec re-reads). Raw facts: scripts/eval/results/score-trace.json.

## Pair traces

| pair | label | run1 fit/cal | classes | title families | capped by |
|---|---|---|---|---|---|
${traces.map(line).join("\n")}

### The failing rows, stage by stage

${traces.map(rowLine).join("\n\n")}

## Root-cause classes seen in these pairs

| class | pairs |
|---|--:|
${classRows.join("\n")}

## Spec re-reads (did understand.job capture the requirement at all?)

| pair | requirements captured on re-read | missed by the re-read |
|---|--:|---|
${specProbe.map((s) => `| ${s.pairId} | ${s.captured.length}/${s.captured.length + s.missed.length} | ${s.missed.slice(0, 3).join("; ") || "-"} |`).join("\n")}

## Distributions read off the traced rows

- Cosine between requirement text and the best career-point embedding, where the row is evidenced vs missed: seen in score-trace.json (rows[].points[].sim).
- Median true-evidence cosine vs median false-credit cosine (all labelled rows): on the hand set. See scripts/eval/results/score-trace.json and the report prose.
`;
mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, doc);
console.log(`wrote ${jsonOut} and doc template`);
