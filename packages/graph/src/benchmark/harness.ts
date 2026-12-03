/**
 * The resume-parsing benchmark: loads fixtures, runs a parser adapter, and scores field-level precision and recall of
 * roles, education, certifications, skills and contact details against hand labels (ground-truth.ts). Pure measurement,
 * no model calls; the parsers themselves live outside this module (the heuristic one in ../heuristic.ts, the model one
 * in the eval runner).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonicalSkill, extractResumeText, heuristicPoints, normalizeDate, parseContact, SCANNED_PDF_ERROR,
  type Contact, type DraftPoint, type ExtractedLink, type ResumeFile,
} from "../index.js";
import { asResumeFile, generatedFixture } from "./generate.js";
import { GROUND_TRUTH, GT_BY_ID, type GtCert, type GtContact, type GtEducation, type GtFixture, type GtRole } from "./ground-truth.js";

// ---- fixtures --------------------------------------------------------------------------------------------------------

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

export type LoadedFixture = { gt: GtFixture; file: ResumeFile };

export function loadFixture(id: string): LoadedFixture {
  const gt = GT_BY_ID.get(id);
  if (!gt) throw new Error(`No ground truth for fixture ${id}`);
  if (gt.format === "pdf" || gt.format === "docx") {
    const generated = generatedFixture(id);
    if (!generated) throw new Error(`No generator entry for fixture ${id}`);
    return { gt, file: asResumeFile(generated) };
  }
  return { gt, file: { name: `${id}.${gt.format}`, mime: gt.format === "md" ? "text/markdown" : "text/plain", bytes: readFileSync(path.join(fixturesDir, `${id}.${gt.format}`)) } };
}

export const allFixtureIds = (): string[] => GROUND_TRUTH.map((g) => g.id);

export type Extracted = { text: string; links: ExtractedLink[]; pages: number; error?: string };

/** The shared extraction step (unpdf / mammoth / text) every in-repo parser sits on. */
export async function extractFixture(file: ResumeFile): Promise<Extracted> {
  const r = await extractResumeText(file);
  return { text: r.text, links: r.links, pages: r.pages, error: r.error };
}

// ---- parsers ---------------------------------------------------------------------------------------------------------

export type ParseOutput = { points: DraftPoint[]; contact: Contact | null; error?: string };

/** A parser under test: turns a resume file into points plus contact details. Extraction is the adapter's business. */
export type ParserAdapter = {
  id: string;
  licence: string;
  /** One line on what it is, for the report table. */
  note?: string;
  run(file: ResumeFile, extracted: Extracted): ParseOutput;
};

/** The deterministic fallback parser plus the deterministic contact finder: Nori's no-model path. */
export const HEURISTIC_PARSER: ParserAdapter = {
  id: "heuristic",
  licence: "in-repo",
  note: "heuristicPoints + parseContact (the fallback parser)",
  run(_file, extracted) {
    if (extracted.error) return { points: [], contact: null, error: extracted.error };
    return { points: heuristicPoints(extracted.text), contact: parseContact(extracted.text, extracted.links) };
  },
};

// ---- comparison helpers ----------------------------------------------------------------------------------------------

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string): Set<string> => new Set(norm(s).split(" ").filter(Boolean));
const digits = (s: string): string => s.replace(/\D/g, "");
const host = (s: string): string => s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/** Dice coefficient over token sets: 1 when identical, 0 when disjoint. */
function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  return (2 * hit) / (a.size + b.size);
}

/** Greedy best-pair matching on a Dice overlap of the key fields; returns [predIndex, goldIndex] pairs. */
function matchPairs<P, G>(pred: P[], gold: G[], keyP: (x: P) => Set<string>, keyG: (x: G) => Set<string>): [number, number][] {
  type Cand = { p: number; g: number; score: number };
  const cands: Cand[] = [];
  const goldKeys = gold.map(keyG);
  for (let p = 0; p < pred.length; p++) {
    for (let g = 0; g < gold.length; g++) {
      const score = dice(keyP(pred[p]!), goldKeys[g]!);
      if (score >= 0.5) cands.push({ p, g, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const usedP = new Set<number>(), usedG = new Set<number>(), pairs: [number, number][] = [];
  for (const c of cands) {
    if (usedP.has(c.p) || usedG.has(c.g)) continue;
    usedP.add(c.p); usedG.add(c.g);
    pairs.push([c.p, c.g]);
  }
  return pairs;
}

type FieldStats = { tp: number; fp: number; fn: number };
const field = (): FieldStats => ({ tp: 0, fp: 0, fn: 0 });
const addMatch = (f: FieldStats, ok: boolean) => { if (ok) f.tp++; else { f.fp++; f.fn++; } };

/** Pred and gold values for one entity's comparable fields. Dates arrive as the parser wrote them ("2022-03"/"2022"). */
type EntitySpec<P, G> = {
  /** Token pools for entity matching, one for each side. */
  keyP: (p: P) => Set<string>;
  keyG: (g: G) => Set<string>;
  /** [name, predicted value, gold value, optional equality (default normalised string equality)]. */
  fields: [name: string, pred: (p: P) => string | null, gold: (g: G) => string | null, cmp?: (a: string | null, b: string | null) => boolean][];
};

const dateOf = (d: string | null): string | null => (d ? normalizeDate(d) : null);
const eq = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : norm(a) === norm(b));

function scoreEntities<P, G>(pred: P[], gold: G[], spec: EntitySpec<P, G>, stats: Record<string, FieldStats>, dates: { tp: number; fp: number; fn: number; partial: number }): { matched: number } {
  for (const [name] of spec.fields) if (!stats[name]) stats[name] = field();
  const dateFields = new Set(["start", "end"]);
  const pairs = matchPairs(pred, gold, spec.keyP, spec.keyG);
  for (const [pi, gi] of pairs) {
    for (const [name, getP, getG, cmp] of spec.fields) {
      const a = name === "start" || name === "end" ? dateOf(getP(pred[pi]!)) : getP(pred[pi]!);
      const b = name === "start" || name === "end" ? dateOf(getG(gold[gi]!)) : getG(gold[gi]!);
      const ok = cmp ? cmp(a, b) : a !== null && b !== null ? norm(a) === norm(b) : eq(a, b);
      addMatch(stats[name]!, ok);
      if (dateFields.has(name)) {
        if (ok) dates.tp++;
        else {
          dates.fp++; dates.fn++;
          if (a && b && a.slice(0, 4) === b.slice(0, 4)) dates.partial++;
        }
      }
    }
  }
  for (let g = 0; g < gold.length; g++) {
    if (pairs.some(([, gi]) => gi === g)) continue;
    for (const [name, , getG] of spec.fields) {
      const v = name === "start" || name === "end" ? dateOf(getG(gold[g]!)) : getG(gold[g]!);
      if (v === null) continue;
      stats[name]!.fn++;
      if (dateFields.has(name)) dates.fn++;
    }
  }
  for (let p = 0; p < pred.length; p++) {
    if (pairs.some(([pi]) => pi === p)) continue;
    for (const [name, getP] of spec.fields) {
      const v = name === "start" || name === "end" ? dateOf(getP(pred[p]!)) : getP(pred[p]!);
      if (v === null) continue;
      stats[name]!.fp++;
      if (dateFields.has(name)) dates.fp++;
    }
  }
  return { matched: pairs.length };
}

// ---- contact ---------------------------------------------------------------------------------------------------------

const CONTACT_FIELDS = [
  "fullName", "email", "phone", "linkedin", "github", "website", "location", "city", "state", "country",
] as const;

function contactMatches(f: keyof GtContact, pred: Contact | null, gold: GtContact): boolean {
  const p = pred ? pred[f] : null;
  const g = gold[f];
  if (p === null || p === undefined || !p) return g === null;
  if (g === null) return false;
  switch (f) {
    case "phone": return digits(p) === digits(g);
    case "email": return p.toLowerCase() === g.toLowerCase();
    case "linkedin": case "github": case "website": return host(p) === host(g);
    default: return norm(p) === norm(g);
  }
}

// ---- scoring ---------------------------------------------------------------------------------------------------------

export type EntityScore = { gold: number; predicted: number; matched: number; fields: Record<string, FieldStats> };
export type SkillsScore = { gold: number; predicted: number; tp: number };
export type ContactScore = { correct: number; total: number; missed: string[]; extra: string[] };
export type FixtureScore = {
  id: string;
  tags: string[];
  roles: EntityScore;
  education: EntityScore;
  certifications: EntityScore;
  skills: SkillsScore;
  contact: ContactScore;
  /** Career points predicted vs the labelled entity count (roles + education + certifications). */
  points: { predicted: number; gold: number; byKind: Record<string, number> };
  dates: FieldStats & { partial: number };
};

const ROLE_SPEC: EntitySpec<DraftPoint, GtRole> = {
  keyP: (p) => tokens(`${p.title} ${p.org ?? ""}`),
  keyG: (g) => tokens(`${g.title} ${g.employer}`),
  fields: [
    ["title", (p) => p.title, (g) => g.title],
    ["employer", (p) => p.org, (g) => g.employer],
    ["start", (p) => p.startDate, (g) => g.start],
    ["end", (p) => p.endDate, (g) => g.end],
  ],
};
const EDU_SPEC: EntitySpec<DraftPoint, GtEducation> = {
  keyP: (p) => tokens(`${p.title} ${p.org ?? ""}`),
  keyG: (g) => tokens(`${g.degree} ${g.school ?? ""}`),
  fields: [
    ["degree", (p) => p.title, (g) => g.degree],
    ["school", (p) => p.org, (g) => g.school],
    ["start", (p) => p.startDate, (g) => g.start],
    ["end", (p) => p.endDate, (g) => g.end],
  ],
};
/** A certification title has canonical forms ("OSHA 30-Hour" for "OSHA 30"); near-equal titles count as correct. */
const certTitleEq = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return a === b;
  if (norm(a) === norm(b)) return true;
  return dice(tokens(a), tokens(b)) >= 0.75;
};

const CERT_SPEC: EntitySpec<DraftPoint, GtCert> = {
  keyP: (p) => tokens(`${p.title} ${p.org ?? ""}`),
  keyG: (g) => tokens(`${g.title} ${g.org ?? ""}`),
  fields: [
    ["title", (p) => p.title, (g) => g.title, certTitleEq],
    ["org", (p) => p.org, (g) => g.org],
    ["start", (p) => p.startDate, (g) => g.start],
    ["end", (p) => p.endDate, (g) => g.end],
  ],
};

const skillKey = (s: string): string => norm(canonicalSkill(s) ?? s);

export function score(output: ParseOutput, gt: GtFixture): FixtureScore {
  const dates = { ...field(), partial: 0 };
  const roles: EntityScore = { gold: gt.roles.length, predicted: 0, matched: 0, fields: {} };
  const education: EntityScore = { gold: gt.education.length, predicted: 0, matched: 0, fields: {} };
  const certifications: EntityScore = { gold: gt.certifications.length, predicted: 0, matched: 0, fields: {} };
  const byKind: Record<string, number> = {};
  const skills = new Set<string>();
  let predictedEntities = 0;
  for (const p of output.points) {
    byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
    for (const s of p.skills) skills.add(skillKey(s));
    if (p.kind === "role") { roles.predicted++; predictedEntities++; }
    else if (p.kind === "education") { education.predicted++; predictedEntities++; }
    else if (p.kind === "certification") { certifications.predicted++; predictedEntities++; }
  }
  roles.matched = scoreEntities(output.points.filter((p) => p.kind === "role"), gt.roles, ROLE_SPEC, roles.fields, dates).matched;
  education.matched = scoreEntities(output.points.filter((p) => p.kind === "education"), gt.education, EDU_SPEC, education.fields, dates).matched;
  certifications.matched = scoreEntities(output.points.filter((p) => p.kind === "certification"), gt.certifications, CERT_SPEC, certifications.fields, dates).matched;

  const goldSkills = new Set(gt.skills.map(skillKey));
  const skillTp = [...goldSkills].filter((s) => skills.has(s)).length;
  const missed: string[] = [], extra: string[] = [];
  let correct = 0;
  for (const f of CONTACT_FIELDS) {
    if (contactMatches(f, output.contact, gt.contact)) correct++;
    else if (gt.contact[f] !== null) missed.push(f);
    else extra.push(f);
  }

  const datesOnly = { tp: dates.tp, fp: dates.fp, fn: dates.fn, partial: dates.partial };
  return {
    id: gt.id,
    tags: gt.tags,
    roles, education, certifications,
    skills: { gold: goldSkills.size, predicted: skills.size, tp: skillTp },
    contact: { correct, total: CONTACT_FIELDS.length, missed, extra },
    points: { predicted: predictedEntities, gold: gt.roles.length + gt.education.length + gt.certifications.length, byKind },
    dates: datesOnly,
  };
}

// ---- aggregates ------------------------------------------------------------------------------------------------------

const pr = (tp: number, fp: number, fn: number): { p: number | null; r: number | null; f1: number | null } => {
  const p = tp + fp ? tp / (tp + fp) : null, r = tp + fn ? tp / (tp + fn) : null;
  const f1 = p !== null && r !== null ? (p + r ? (2 * p * r) / (p + r) : 0) : null;
  return { p, r, f1 };
};

export type EntityAggregate = { gold: number; predicted: number; matched: number; fields: Record<string, { p: number | null; r: number | null; f1: number | null }> };
export type Aggregate = {
  fixtures: number;
  roles: EntityAggregate;
  education: EntityAggregate;
  certifications: EntityAggregate;
  skills: { gold: number; predicted: number; tp: number; p: number | null; r: number | null; f1: number | null };
  contact: { accuracy: number | null; missed: Record<string, number>; extra: Record<string, number> };
  dates: { p: number | null; r: number | null; f1: number | null; partial: number };
  /** Micro-F1 over every role/education/certification field. */
  fieldF1: number | null;
  points: { predicted: number; gold: number };
};

function aggEntity(scores: FixtureScore[], pick: (s: FixtureScore) => EntityScore): EntityAggregate {
  const gold = scores.reduce((n, s) => n + pick(s).gold, 0);
  const predicted = scores.reduce((n, s) => n + pick(s).predicted, 0);
  const matched = scores.reduce((n, s) => n + pick(s).matched, 0);
  const fields: Record<string, { p: number | null; r: number | null; f1: number | null }> = {};
  for (const name of new Set(scores.flatMap((s) => Object.keys(pick(s).fields)))) {
    const t = scores.reduce((n, s) => n + (pick(s).fields[name]?.tp ?? 0), 0);
    const f = scores.reduce((n, s) => n + (pick(s).fields[name]?.fp ?? 0), 0);
    const m = scores.reduce((n, s) => n + (pick(s).fields[name]?.fn ?? 0), 0);
    fields[name] = pr(t, f, m);
  }
  return { gold, predicted, matched, fields };
}

export function aggregate(scores: FixtureScore[]): Aggregate {
  const entityTp = scores.reduce((n, s) => n + Object.values(s.roles.fields).reduce((a, f) => a + f.tp, 0)
    + Object.values(s.education.fields).reduce((a, f) => a + f.tp, 0)
    + Object.values(s.certifications.fields).reduce((a, f) => a + f.tp, 0), 0);
  const entityFp = scores.reduce((n, s) => n + Object.values(s.roles.fields).reduce((a, f) => a + f.fp, 0)
    + Object.values(s.education.fields).reduce((a, f) => a + f.fp, 0)
    + Object.values(s.certifications.fields).reduce((a, f) => a + f.fp, 0), 0);
  const entityFn = scores.reduce((n, s) => n + Object.values(s.roles.fields).reduce((a, f) => a + f.fn, 0)
    + Object.values(s.education.fields).reduce((a, f) => a + f.fn, 0)
    + Object.values(s.certifications.fields).reduce((a, f) => a + f.fn, 0), 0);
  const skillTp = scores.reduce((n, s) => n + s.skills.tp, 0);
  const skillGold = scores.reduce((n, s) => n + s.skills.gold, 0);
  const skillPred = scores.reduce((n, s) => n + s.skills.predicted, 0);
  const contactCorrect = scores.reduce((n, s) => n + s.contact.correct, 0);
  const contactTotal = scores.reduce((n, s) => n + s.contact.total, 0);
  const missed: Record<string, number> = {}, extra: Record<string, number> = {};
  for (const s of scores) {
    for (const f of s.contact.missed) missed[f] = (missed[f] ?? 0) + 1;
    for (const f of s.contact.extra) extra[f] = (extra[f] ?? 0) + 1;
  }
  const dateTp = scores.reduce((n, s) => n + s.dates.tp, 0);
  const dateFp = scores.reduce((n, s) => n + s.dates.fp, 0);
  const dateFn = scores.reduce((n, s) => n + s.dates.fn, 0);
  return {
    fixtures: scores.length,
    roles: aggEntity(scores, (s) => s.roles),
    education: aggEntity(scores, (s) => s.education),
    certifications: aggEntity(scores, (s) => s.certifications),
    skills: { gold: skillGold, predicted: skillPred, tp: skillTp, ...pr(skillTp, skillPred - skillTp, skillGold - skillTp) },
    contact: { accuracy: contactTotal ? contactCorrect / contactTotal : null, missed, extra },
    dates: { ...pr(dateTp, dateFp, dateFn), partial: scores.reduce((n, s) => n + s.dates.partial, 0) },
    fieldF1: pr(entityTp, entityFp, entityFn).f1,
    points: {
      predicted: scores.reduce((n, s) => n + s.points.predicted, 0),
      gold: scores.reduce((n, s) => n + s.points.gold, 0),
    },
  };
}

/** Roll scores up per failure-class tag ("dates", "layout", ...). */
export function aggregateByTag(scores: FixtureScore[]): Record<string, Aggregate> {
  const tags = new Set(scores.flatMap((s) => s.tags));
  const out: Record<string, Aggregate> = {};
  for (const tag of tags) out[tag] = aggregate(scores.filter((s) => s.tags.includes(tag)));
  return out;
}

/** Integrity checks on the labels themselves: formats, dates, fixture files present. Returns a list of problems. */
export function validateGroundTruth(): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const dateRe = /^\d{4}(-\d{2})?$/;
  for (const g of GROUND_TRUTH) {
    if (ids.has(g.id)) problems.push(`${g.id}: duplicate id`);
    ids.add(g.id);
    const checkDate = (d: string | null, what: string) => {
      if (d !== null && !dateRe.test(d)) problems.push(`${g.id}: ${what} "${d}" is not YYYY or YYYY-MM`);
      if (d?.length === 7 && !(Number(d.slice(5)) >= 1 && Number(d.slice(5)) <= 12)) problems.push(`${g.id}: ${what} "${d}" month out of range`);
    };
    g.roles.forEach((r, i) => { checkDate(r.start, `role ${i} start`); checkDate(r.end, `role ${i} end`); });
    g.education.forEach((e, i) => { checkDate(e.start, `education ${i} start`); checkDate(e.end, `education ${i} end`); });
    g.certifications.forEach((ct, i) => { checkDate(ct.start, `certification ${i} start`); checkDate(ct.end, `certification ${i} end`); });
    if (g.contact.email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.contact.email)) problems.push(`${g.id}: bad email`);
    try { loadFixture(g.id); } catch (e) { problems.push(`${g.id}: fixture file missing (${e instanceof Error ? e.message : String(e)})`); }
  }
  return problems;
}

export { SCANNED_PDF_ERROR };
