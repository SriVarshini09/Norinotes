import type { StoredJobSpec } from "./understand.js";
import { requirementWords } from "./fit.js";

/**
 * BM25 as the lexical arm of the vector rank (PRE-61 Phase 1.5, plans/scoring-upgrade.md): hybrid lexical+dense
 * consistently beats either arm alone on this shape of task, and a tuned convex combination beats reciprocal rank
 * fusion (Bruch et al., TOIS 2023). Nori's dense arm can miss a job whose spec names exactly what the person has
 * done but whose embedding drifts; the lexical arm puts it back.
 *
 * The corpus is small and per-user (the candidates one shortlist build ranks), so term statistics come from that
 * one corpus, computed at rank time - no index to maintain, no storage. The document is the spec's own text (title,
 * requirement phrases, skill names), tokenised with the same stemmer and stopword list the detailed fit uses, so a
 * requirement word scores the same everywhere. The query is what the person's career points say.
 */

/** Dense weight of the convex combination (BM25 as the rest), tuned on the labelled set by
 *  scripts/eval/hybrid-tune.mts: every alpha in 0.45-1.0 beat dense-only held-out (docs/eval/calibration-run1.md);
 *  0.6 sits in the range the fusion literature measures as best (Bruch et al., TOIS 2023) while leaning dense,
 *  because the labelled set's lexical overlap is inflated by how the labels were constructed. */
export const HYBRID_DENSE_ALPHA = 0.6;
/** How much wider than the candidate cut the dense arm is over-fetched, so BM25 can pull exact-skill jobs back in. */
export const HYBRID_OVERSAMPLE = 2;

/** A repeated title carries the role twice: title terms matter more than body terms. */
const TITLE_REPEATS = 2;

/** Standard Okapi constants; Nori's documents are short, so the length normalisation is gentle. */
const K1 = 1.2;
const B = 0.75;

/** Tokenises spec or point text with the fit scorer's own tokeniser (stemmed, acronym-marked). */
const tokenize = (text: string): string[] => requirementWords(text);

/** The document one job contributes: its title (twice) and everything its spec asks for. */
export function specDocument(title: string, spec: StoredJobSpec): string {
  const parts = [
    ...(title ? [title, ...Array(TITLE_REPEATS - 1).fill(title)] : []),
    ...spec.mustHaves,
    ...spec.niceToHaves,
    ...spec.skills.map((s) => s.name),
  ];
  return parts.join(" ");
}

/** Query side: concatenated text of the career points (tokenising is the caller's job per corpus for df). */
export function scoreBm25(args: {
  docTokens: readonly string[];
  queryTokens: readonly string[];
  /** Document frequency of each term in the corpus. */
  df: ReadonlyMap<string, number>;
  corpusSize: number;
  avgDocLength: number;
}): number {
  const { docTokens, queryTokens, df, corpusSize, avgDocLength } = args;
  if (docTokens.length === 0 || queryTokens.length === 0 || corpusSize === 0) return 0;
  const avg = Math.max(avgDocLength, 1);
  const tf = new Map<string, number>();
  for (const t of docTokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  const uniqueQuery = [...new Set(queryTokens)];
  let score = 0;
  for (const term of uniqueQuery) {
    const f = tf.get(term);
    if (!f) continue;
    const seen = df.get(term) ?? 1;
    // Smoothed idf, Robertson-Sparck-Jones form: always positive at corpus sizes Nori ranks.
    const idf = Math.log(1 + (corpusSize - seen + 0.5) / (seen + 0.5));
    score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + B * (docTokens.length / avg))));
  }
  return score;
}

/** Term statistics for one corpus of documents (the candidates of one shortlist build). */
export function corpus(documents: readonly string[]): { df: Map<string, number>; corpusSize: number; avgDocLength: number } {
  const tokenLists = documents.map((d) => tokenize(d));
  const df = new Map<string, number>();
  let total = 0;
  for (const tokens of tokenLists) {
    total += tokens.length;
    for (const t of new Set(tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return { df, corpusSize: tokenLists.length, avgDocLength: total / Math.max(1, tokenLists.length) };
}

/** Tokenised query from the person's side: their role titles and the skills their career points name. */
export function queryText(args: { roleTitles: readonly string[]; skills: readonly string[]; pointTexts: readonly string[] }): string {
  return [...args.roleTitles, ...args.roleTitles, ...args.skills, ...args.pointTexts].join(" ");
}

/** Min-max normalisation of a corpus's scores to 0..1 for the convex combination (TM2C2 fusion; 0 when flat). */
export function normaliseScores(scores: readonly number[]): number[] {
  const lo = Math.min(...scores, 0);
  const hi = Math.max(...scores, 0);
  return scores.map((s) => (hi > lo ? (s - lo) / (hi - lo) : 0));
}
