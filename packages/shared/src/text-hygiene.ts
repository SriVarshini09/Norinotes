/**
 * Text hygiene before anything is embedded (PRE-61, plans/scoring-upgrade.md Phase 1.3).
 *
 * Public audit work measured an embedding-score shift of +0.91 SD from markdown formatting alone, with no words
 * changed: markers, layout and boilerplate sections are content-free to the reader but move the vector. This strips
 * what a posting carries before the text reaches an embedding call - markdown markers and list bullets, whitespace
 * runs, and the sections and lines that never carry requirements ("About us", "What we offer", benefits lists, EEO
 * and legal statements). Requirement-bearing headings ("Requirements", "What you'll do") stay; only promotional or
 * legal boilerplate goes.
 *
 * Used by the job embedding text (match/understand.ts) and the career-point embedding text (graph/embeddings.ts).
 * The stored text is untouched: hygiene is for the embedding input only.
 */

/** Headings whose sections never decide a match. Requirement and responsibility headings are kept. */
const BOILERPLATE_HEADINGS = [
  "about us", "about the company", "about (?!the role|you|this role|your)[a-z0-9&' ]*", "who we are", "our company",
  "our story", "our mission", "what we offer", "what you'll get", "what we bring", "perks and benefits", "perks",
  "benefits", "why join", "why us", "why work with us", "why work here", "our benefits", "compensation and benefits",
  "equal opportunity", "equal employment opportunity", "diversity", "commitment to diversity", "how to apply",
  "to apply", "apply now", "note to agencies", "e-verify", "background check", "other duties",
] as const;

/** A boilerplate heading line plus the non-heading lines of its section. Run before the markers are stripped. */
const SECTION_RE = new RegExp(
  `^[ \\t]*#{0,6}[ \\t]*(?:${BOILERPLATE_HEADINGS.join("|")})\\b[^\\n]*\\n(?:[ \\t]*(?!#{1,6}\\s)[^\\n]*(?:\\n|$))*`,
  "gim",
);

const LIST_PREFIX = /^[ \t]*(?:[-*•‣·]|\d+[.)])[ \t]+/gm;

/** Section-less boilerplate lines: the EEO and legal sentences carriers put at the end of a posting. */
const BOILERPLATE_LINE = new RegExp(
  "("
  + "(?:we are|we're|our company is|we offer|we provide)\\s+(?:an? )?\\w*\\s*(?:equal opportunity|affirmative action|drug.?free)"
  + "|equal opportunity employer|affirmative action employer|e-verify employer"
  + "|we\\s+(?:celebrate|value|embrace)\\s+diversity"
  + "|all (?:qualified )?applicants will receive consideration"
  + "|without regard to (?:race|sex|age|religion|color\\b|national origin|disability|veteran status|gender identity|sexual orientation|any other)"
  + "|reasonable accommodations?\\b[^\\n]*"
  + "|if you need (?:an )?accommodation"
  + "|does not (?:sponsor|discriminate)|drug.?free workplace|background check (?:is )?required"
  + ")[^.!?]*[.!?]*[ \\t]*\n?",
  "gim",
);

/**
 * Posting/career text as the embedding should see it: boilerplate sections and EEO lines gone, markdown markers and
 * list bullets flattened, whitespace collapsed to single spaces. Idempotent (stripping twice changes nothing).
 */
export function cleanForEmbedding(text: string): string {
  let out = text ?? "";
  out = out.replace(/```[\s\S]*?```/g, " ");
  out = out.replace(SECTION_RE, " ");
  out = out.replace(BOILERPLATE_LINE, " ");
  out = out.replace(/`([^`]*)`/g, "$1");
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  out = out.replace(/^#{1,6}[ \t]*/gm, " ");
  out = out.replace(/^[ \t]*[>]+/gm, " ");
  out = out.replace(/(\*\*\*|\*\*|__|~~)/g, " ");
  out = out.replace(/(^|\s)[*_]([^*_\n]{1,80})[*_](?=\s|$|[.,;:)])/g, "$1$2");
  out = out.replace(LIST_PREFIX, "");
  out = out.replace(/^[ \t]*\|[ \t]*/gm, "");
  out = out.replace(/[ \t]{2,}/g, " ").replace(/\s*\n+\s*/g, " ");
  return out.trim();
}
