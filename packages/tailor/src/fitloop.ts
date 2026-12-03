/**
 * The fit-tuned render loop: measure the resume the employer will read against the posting with the production scorer
 * (`scoreFit`, injected - @norinote/tailor does not depend on @norinote/match), and when that reading is under the
 * person's floor, adjust the emphasis of the same content and measure once more, inside a bounded round budget.
 *
 * Emphasis is selection only: bullets are shown or not shown, never written. Every added bullet is a verbatim line of a
 * career point the person already has, so nothing can be invented here; the provenance validator (validate.ts) still
 * audits the final resume. The path is deterministic and free; the model rewrite pass (rewrite.ts) runs after this loop
 * under its own budget, exactly as before.
 */
import type { CareerPoint, FitMapEntry, JobSpec } from "@norinote/shared";
import { bulletSupports, type EvidenceIndex } from "./evidence.js";
import { selectContent, type SelectInput, type Selection } from "./select.js";
import { renderResumeText } from "./export.js";
import { sharesFact } from "./facts.js";
import type { ResumeContact, ResumeContent } from "./types.js";

/** Calibrated score of one render (the employer's-eye fit, from the injected production scorer). */
export type RenderScore = { fit: number; calibrated: number };

/** Scores one render the way the fit is scored. `resumeText` is the render's own plain text (word-evidence fallback). */
export type RenderScorer = (render: ResumeContent, resumeText: string) => Promise<RenderScore>;

/** One measured round of the loop. */
export type FitLoopRound = { round: number; action: string; fit: number; calibrated: number; gaps: number };

export type FitLoopResult = {
  /** The emphasized content to keep tailoring from (the base selection when nothing changed or emphasis did not help). */
  content: ResumeContent;
  /** The plain selection, unchanged: what tailoring started from. */
  base: ResumeContent;
  rounds: FitLoopRound[];
  stopReason: "no-scorer" | "threshold" | "budget" | "no-lever" | "below-target";
  /** Requirement texts the emphasis round put on the resume. */
  added: string[];
  /** The bullets the emphasis round inserted, for the change log. */
  inserted: Array<{ bulletId: string; text: string; containerId: string }>;
};

export type FitLoopInput = {
  points: CareerPoint[];
  spec: JobSpec | null;
  fitMap: FitMapEntry[];
  contact: ResumeContact & { name: string };
  jobTitle?: string | null;
  now?: Date;
  /** Built from spec, fit map and points when not given. */
  evidence?: EvidenceIndex;
  /** Calibrated score to reach; the person's lane minimum fits. Required with a scorer. */
  target: number;
  /** Rounds including the first measurement. 1 = measure only. Default 2: one emphasis round. */
  maxRounds?: number;
  /** The production scorer. Without one the loop is the plain selection and nothing changes. */
  scorer?: RenderScorer | null;
};

/**
 * What the render shows as evidence, for the scorer: each shown container as one point whose text is exactly what the
 * resume prints for it, plus the education and certification points the resume prints. Facts never leave the source
 * point - title, organisation, dates, skills, scope and metrics are carried over as-is and the text is only subset to
 * the shown lines - so a render can hide evidence but never add any.
 */
export type RenderPoint = {
  id: string;
  kind: "role" | "project" | "education" | "certification";
  title: string;
  org: string | null;
  startDate: string | null;
  endDate: string | null;
  text: string;
  skills: string[];
  scope: Record<string, unknown>;
  metrics: Record<string, unknown>;
  embedding: number[] | null;
};

/** The source facts a render may draw its points from: what shared CareerPoint and match's EvidencePoint both carry. */
export type PointSource = {
  id: string;
  kind: string;
  title: string;
  org: string | null;
  startDate: string | null;
  endDate: string | null;
  text: string;
  skills: readonly string[];
  scope: Record<string, unknown>;
  metrics: Record<string, unknown>;
};

export function renderEvidencePoints(content: ResumeContent, points: readonly PointSource[]): RenderPoint[] {
  const byId = new Map(points.map((p) => [p.id, p]));
  const out: RenderPoint[] = [];
  for (const r of content.experience) {
    const p = byId.get(r.careerPointId);
    if (!p || r.bullets.length === 0) continue;
    out.push({
      id: p.id, kind: "role", title: r.title, org: r.company, startDate: r.start ?? p.startDate ?? null, endDate: r.end ?? null,
      text: [r.title, r.company, [r.start, r.end ?? "present"].filter(Boolean).join(" to "), ...r.bullets.map((b) => b.text)].filter(Boolean).join("\n"),
      skills: [...p.skills], scope: p.scope, metrics: p.metrics, embedding: null,
    });
  }
  for (const pr of content.projects) {
    const p = byId.get(pr.careerPointId);
    if (!p || pr.bullets.length === 0) continue;
    out.push({
      id: p.id, kind: "project", title: pr.name, org: null, startDate: p.startDate ?? null, endDate: p.endDate ?? null,
      text: [pr.name, ...pr.bullets.map((b) => b.text)].filter(Boolean).join("\n"),
      skills: [...p.skills], scope: p.scope, metrics: p.metrics, embedding: null,
    });
  }
  for (const e of content.education) {
    const p = byId.get(e.careerPointId);
    if (!p) continue;
    out.push({
      id: p.id, kind: "education", title: e.degree ?? e.school, org: e.school, startDate: e.start ?? p.startDate ?? null, endDate: e.end ?? p.endDate ?? null,
      text: [e.school, e.degree, e.field].filter(Boolean).join("\n"), skills: [...p.skills], scope: p.scope, metrics: p.metrics, embedding: null,
    });
  }
  const shownCertText = (content.certifications ?? []).join("\n").toLowerCase();
  if (shownCertText) {
    for (const p of points) {
      if (p.kind !== "certification" || !shownCertText.includes(p.title.toLowerCase())) continue;
      out.push({ id: p.id, kind: "certification", title: p.title, org: null, startDate: p.startDate ?? null, endDate: p.endDate ?? null, text: p.title, skills: [...p.skills], scope: p.scope, metrics: p.metrics, embedding: null });
    }
  }
  return out;
}

/** Requirement texts the shown bullets support, by what each bullet's own words and its container's point prove. */
function shownRequirements(content: ResumeContent, selection: Selection): Set<string> {
  const out = new Set<string>();
  for (const entry of [...content.experience, ...content.projects]) {
    for (const b of entry.bullets) {
      for (const e of bulletSupports(selection.evidence, b.text, [entry.careerPointId])) out.add(e.text);
    }
  }
  return out;
}

/** At most this many emphasis bullets are added across the whole resume. */
export const MAX_EMPHASIS_BULLETS = 4;

/** Supported requirements the render does not show, heaviest first. */
function gapsOf(selection: Selection, shown: ReadonlySet<string>) {
  return selection.topRequirements.filter((r) => !shown.has(r.requirement));
}

/** The emphasis itself: verbatim career-point lines for supported requirements the page does not show yet, appended to
 * their own role. Returns the content untouched when nothing can be added. */
export function emphasizeForGaps(selection: Selection): { content: ResumeContent; added: string[]; inserted: Array<{ bulletId: string; text: string; containerId: string }> } {
  const content = structuredClone(selection.content);
  const shownTexts = [...content.experience.flatMap((r) => r.bullets), ...content.projects.flatMap((p) => p.bullets)].map((b) => b.text);
  const gaps = gapsOf(selection, shownRequirements(content, selection));
  if (gaps.length === 0) return { content, added: [], inserted: [] };
  const gapTexts = new Set(gaps.map((g) => g.requirement));
  const added: string[] = [];
  const inserted: Array<{ bulletId: string; text: string; containerId: string }> = [];
  for (const [containerId, candidates] of selection.extras) {
    for (const b of candidates) {
      if (added.length >= MAX_EMPHASIS_BULLETS) break;
      if (shownTexts.some((t) => sharesFact(b.text, t))) continue;
      const covers = bulletSupports(selection.evidence, b.text, [containerId]).map((e) => e.text);
      if (!covers.some((t) => gapTexts.has(t))) continue;
      const owner = [...content.experience, ...content.projects].find((x) => x.careerPointId === containerId);
      if (!owner || owner.bullets.some((x) => sharesFact(x.text, b.text))) continue;
      owner.bullets.push(b);
      shownTexts.push(b.text);
      added.push(...covers.filter((t) => gapTexts.has(t)));
      inserted.push({ bulletId: b.id, text: b.text, containerId });
    }
  }
  return { content, added: [...new Set(added)], inserted };
}

/**
 * The loop itself: measure the plain selection, and when it is under the target and a round is left, put the supported
 * requirements the page hides onto it and measure again. It keeps the emphasized content only when the second look
 * actually scored higher - emphasis can hide noise as easily as it can lose coverage, so the measurement decides.
 */
export async function fitLoop(input: FitLoopInput): Promise<FitLoopResult> {
  const now = input.now ?? new Date();
  const select: SelectInput = { points: input.points, fitMap: input.fitMap, spec: input.spec, contact: input.contact, now, jobTitle: input.jobTitle ?? undefined, evidence: input.evidence };
  const selection = selectContent(select);
  const base = structuredClone(selection.content);
  const maxRounds = Math.max(1, input.maxRounds ?? 2);
  if (!input.scorer) {
    return { content: base, base, rounds: [], stopReason: "no-scorer", added: [], inserted: [] };
  }
  const round = (action: string, n: number, content: ResumeContent, gapsBefore: number): Promise<FitLoopRound> =>
    input.scorer!(content, renderResumeText(content)).then((s) => ({ round: n, action, fit: s.fit, calibrated: s.calibrated, gaps: gapsBefore }));

  const first = await round("selection", 1, base, gapsOf(selection, shownRequirements(base, selection)).length);
  const rounds = [first];
  if (first.calibrated >= input.target) return { content: base, base, rounds, stopReason: "threshold", added: [], inserted: [] };
  if (maxRounds < 2) return { content: base, base, rounds, stopReason: "budget", added: [], inserted: [] };

  const emphasized = emphasizeForGaps(selection);
  if (emphasized.added.length === 0) return { content: base, base, rounds, stopReason: "no-lever", added: [], inserted: [] };
  const second = await round("emphasis", 2, emphasized.content, first.gaps);
  rounds.push(second);
  if (second.calibrated > first.calibrated) {
    return {
      content: emphasized.content, base, rounds,
      stopReason: second.calibrated >= input.target ? "threshold" : "below-target", added: emphasized.added, inserted: emphasized.inserted,
    };
  }
  return { content: base, base, rounds, stopReason: "no-lever", added: [], inserted: [] };
}
