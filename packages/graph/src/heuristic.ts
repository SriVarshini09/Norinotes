/**
 * Deterministic resume parser: sections, role headers with date ranges, bullets, skill lists. It is the fallback when
 * the model's output is invalid, so a resume still yields career points. It never invents anything: every point carries
 * the resume line it came from.
 */
import { certificationsFromSections, type CertSections } from "./certifications.js";
import { CERT_WORD } from "./certifications.js";
import { findSkills, normalizeSkills } from "./skills.js";
import {
  DATE_RANGE, DATE_SOURCE, extractMetrics, extractScope, isPresent, normalizeDate, sectionOf, type Metric, type Section,
} from "./text.js";

export type PointKind = "role" | "project" | "achievement" | "education" | "skill" | "certification";

/** A career point before it is stored. Skills are canonical; `metrics` hold numbers and what they measure. */
export type DraftPoint = {
  kind: PointKind;
  title: string;
  org: string | null;
  startDate: string | null;
  endDate: string | null;
  text: string;
  skills: string[];
  scope: Record<string, unknown>;
  metrics: Metric[];
  sourceQuote: string | null;
};

const BULLET = /^\s*(?:[•·●▪■◦‣▸►○∙]\s*|[-–—*]\s+)(.+?)\s*$/;
const TITLE_RE = /\b(engineer(?:ing)?|developer|programmer|manager|director|analyst|designer|scientist|lead|intern|internship|consultant|architect|specialist|associate|officer|president|vp|vice president|head|founder|co-founder|cto|ceo|coo|cfo|coordinator|representative|executive|administrator|technician|strategist|researcher|recruiter|accountant|owner|principal|staff|senior|junior|sr\.?|jr\.?|assistant|advisor|writer|editor|marketer|agent|trainee|apprentice|fellow|teacher|instructor|professor|sales|swe|sde|devops|sre|tester|qa|admin|partner|supervisor|generalist)\b/i;
const COMPANY_HINT = /\b(?:inc|llc|ltd|limited|corp|corporation|company|gmbh|plc|pvt|labs?|technologies|group|holdings|bank|studios?|ventures|solutions|university|hospital|agency)\b\.?/i;
const EMPLOYMENT_PART = /^\(?(?:intern(?:ship)?|contract(?:or)?|freelance|part[- ]time|full[- ]time|temporary|temp|apprentice(?:ship)?|seasonal|permanent|self[- ]employed)\)?$/i;
/** "City, ST", "City, State", "Remote" — but not a title or employer that merely contains a comma ("Supervisor, Home Improvement"). */
function isLocationPart(p: string): boolean {
  if (/^(?:remote|hybrid|on-?site)(?:\s*\(.*\))?$/i.test(p)) return true;
  if (TITLE_RE.test(p)) return false;
  const m = /^([A-Z][\p{L}.' ]{1,40}?),\s*([A-Z][\p{L}]*(?:\s+[A-Z][\p{L}]*)?)$/u.exec(p);
  if (!m) return false;
  if (/^[A-Z]{2}$/.test(m[2]!)) return true;
  return m[1]!.trim().split(/\s+/).length <= 2 && m[2]!.split(/\s+/).length <= 2;
}
/** Product names that tag a role ("Cloud Infrastructure Engineer, Google Cloud") are employer context, not the title. */
const PRODUCT_TAIL = /[,–-]\s*(?:Google Cloud(?: Platform)?|Amazon Web Services|AWS|Microsoft Azure|Azure|GCP)\s*$/i;
const SEP_RE = /\s[|•·—–-]\s/;
const DEGREE_RE = /\b(?:bachelor|master|doctor|ph\.?d|b\.?s\.?c?|b\.?a\.?|b\.?e\.?|b\.?tech|m\.?s\.?c?|m\.?a\.?|m\.?tech|mba|diploma|associate|certificate|certification|high school|degree)\b/i;
const SCHOOL_RE = /\b(?:university|college|institute|school|academy|polytechnic)\b/i;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const stripEdges = (s: string) => s.replace(/^[\s,;:|•·–—)-]+|[\s,;:|•·–—(-]+$/g, "");

/** "DataEngineer" from a poor text layer: split camelCase runs, glued small words and dot joins. Used sparingly. */
function deglue(s: string): string {
  if (/\s/.test(s) || s.length < 10 || !/[a-z][A-Z]/.test(s)) return s;
  const camel = s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\.(?=[a-z])/g, ". ");
  const out: string[] = [];
  for (const token of camel.split(/\s+/)) {
    // "inStatistics" -> "in Statistics", "Instituteof" -> "Institute of"; never split inside an ordinary word.
    const mid = /^(.+?[a-z])(of|in|for|and|the|at|on|to)([A-Z].*)$/.exec(token);
    if (mid) { out.push(mid[1]!, mid[2]!, mid[3]!); continue; }
    const end = /^(.+?[a-z])(of|in|for|and|the|at|on|to)$/.exec(token);
    if (end) { out.push(end[1]!, end[2]!); continue; }
    out.push(token);
  }
  return out.join(" ").trim();
}

type Header = { title: string; org: string | null; start: string | null; end: string | null; lone: boolean; raw: string };

function parseHeader(rawLines: string[]): Header {
  const raw = rawLines.join(" | ");
  // A pending line that carried an inline heading label ("EXPERIENCE: Senior Engineer | …") loses the label.
  let s = raw.replace(/^\s*(?:(?:professional|work|relevant|contract|consulting|freelance)\s+)?(?:experience|employment|education(?:\s+and\s+certifications?)?|certifications?|licen[sc]es?|skills?|summary|projects?)\s*:\s*/i, "");
  let start: string | null = null, end: string | null = null, lone = false;
  const m = DATE_RANGE.exec(s);
  if (m) {
    start = normalizeDate(m[1]);
    end = isPresent(m[2]) ? null : normalizeDate(m[2]);
    s = s.replace(m[0], " | ");
  } else {
    // "Product Analytics Intern | Fernwood Software | Summer 2023": a single date is the start, open-ended.
    const single = new RegExp(`(?<![A-Za-z])(${DATE_SOURCE})(?![\\w])`, "i").exec(s);
    if (single) {
      start = normalizeDate(single[1]);
      lone = true;
      s = s.replace(single[0], " | ");
    }
  }
  let parts = s.split(/\s*[|•·]\s*|\s+[—–]\s+|\s+-\s+|\s{3,}/).map((p) => stripEdges(clean(p))).filter(Boolean);
  parts = parts.flatMap((p) => {
    const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(p);
    return at && TITLE_RE.test(at[1]!) ? [at[1]!, at[2]!] : [p];
  });
  parts = parts.map(deglue).filter((p) => !EMPLOYMENT_PART.test(p) && !isLocationPart(p));
  if (parts.length === 1) {
    const c = parts[0]!.split(/\s*,\s*/);
    if (c.length >= 2 && TITLE_RE.test(c[0]!) && !TITLE_RE.test(c[1]!)) parts = [c[0]!, c.slice(1).join(", ")];
  }
  // The title is the part with the most title words; company hints ("Inc", "Labs") count against it.
  let ti = 0, best = -Infinity;
  const words = new RegExp(TITLE_RE.source, "gi");
  parts.forEach((p, i) => {
    const n = p.match(words)?.length ?? 0;
    const score = n * 2 - (COMPANY_HINT.test(p) ? 3 : 0) - i * 0.1;
    if (n > 0 && score > best) { best = score; ti = i; }
  });
  let title = clean(parts[ti] ?? "");
  const org = parts.find((p, i) => i !== ti && !/^\d+$/.test(p)) ?? null;
  if (parts.length >= 2) title = title.replace(PRODUCT_TAIL, "").trim();
  return { title, org: org ? clean(org) : null, start, end, lone, raw: rawLines.join(" ") };
}

function looksLikeHeader(line: string): boolean {
  if (DATE_RANGE.test(line)) return true;
  if (line.length <= 90 && !/[.;]$/.test(line) && (SEP_RE.test(line) || (/\s(?:at|@)\s/.test(line) && TITLE_RE.test(line)))) return true;
  return line.length <= 60 && /^[A-Z]/.test(line) && TITLE_RE.test(line) && !/[.;,]$/.test(line);
}

type Block = { header: Header; bullets: string[]; quotes: string[] };

/**
 * Flat ATS exports keep every entry on one line ("Principal Engineer | Acme | Mar 2021 - Present | did things; Senior
 * Engineer | ..."). A line with two or more date ranges is cut where a new "Title | Org | date" header begins.
 */
const DATE_RANGE_G = new RegExp(DATE_RANGE.source, "gi");
const NEW_ENTRY = /(?:;\s*|\.\s+)(?=[A-Z][^;|]{0,70}\|[^|]+\|)/;

function expandEntries(line: string): string[] {
  if ((line.match(DATE_RANGE_G)?.length ?? 0) < 2) return [line];
  const out: string[] = [];
  for (const piece of line.split(NEW_ENTRY)) {
    if (out.length && !/^[A-Z][^;|]{0,70}\|[^|]+\|/.test(piece)) {
      out[out.length - 1] = `${out[out.length - 1]}; ${piece}`;
      continue;
    }
    out.push(piece);
  }
  return out;
}

/** Group lines into entries: a header (title, organisation, dates) followed by bullets. Used for experience and projects. */
const CONTACT_LINE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}|^\s*(?:phone|e-?mail|tel(?:ephone)?)\s*[:=]/i;

function parseEntries(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let pending: string[] = [];
  let cur = null as Block | null;
  let hasLast = false;
  const flush = () => {
    if (!pending.length) return;
    const header = parseHeader(pending);
    pending = [];
    hasLast = false;
    if (!header.title) return;
    cur = { header, bullets: [], quotes: [] };
    blocks.push(cur);
  };
  for (const raw of lines) {
    for (const line of expandEntries(raw.trim())) {
      if (!line) continue;
      // A contact line never belongs to a role header.
      if (CONTACT_LINE.test(line)) { flush(); continue; }
      const b = BULLET.exec(line);
      if (b) {
        if (pending.length) flush();
        if (!cur) continue;
        cur.bullets.push(clean(b[1]!));
        cur.quotes.push(line);
        hasLast = true;
        continue;
      }
      const hasRange = DATE_RANGE.test(line);
      if (cur && hasLast && !pending.length && !looksLikeHeader(line)) {
        const last = cur.bullets.length - 1;
        cur.bullets[last] = clean(`${cur.bullets[last]} ${line}`);
        cur.quotes[last] = `${cur.quotes[last]} ${line}`.trim();
        continue;
      }
      if (hasRange && pending.some((p) => DATE_RANGE.test(p))) flush();
      if (pending.length >= 3) flush();
      const prose = line.length > 110 || line.split(/\s+/).length > 14;
      if (prose && !hasRange && pending.length) flush();
      // A prose line carrying a date range is a new entry header, not a bullet of the previous one.
      if (cur && !hasLast && !pending.length && prose && !hasRange) {
        cur.bullets.push(clean(line));
        cur.quotes.push(line);
        hasLast = true;
        continue;
      }
      if (prose && !hasRange) continue;
      pending.push(line);
    }
  }
  flush();
  return blocks;
}

const uniqMetrics = (ms: Metric[]) => {
  const seen = new Set<string>();
  return ms.filter((m) => { const k = `${m.value}${m.unit}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
};

function entryToPoints(kind: "role" | "project", b: Block): DraftPoint[] {
  const text = b.bullets.map((x) => `• ${x}`).join("\n");
  const all = `${b.header.title} ${text}`;
  const scope: Record<string, unknown> = {};
  for (const bullet of b.bullets) for (const [k, v] of Object.entries(extractScope(bullet))) if (!(k in scope)) scope[k] = v;
  const points: DraftPoint[] = [{
    kind,
    title: b.header.title,
    org: b.header.org,
    startDate: b.header.start,
    endDate: b.header.end,
    text: text || b.header.raw,
    skills: findSkills(all),
    scope,
    metrics: uniqMetrics(b.bullets.flatMap(extractMetrics)),
    sourceQuote: b.header.raw,
  }];
  // A bullet with a number is worth its own point: "cut p95 latency 40%" is what a recruiter reads.
  b.bullets.forEach((bullet, i) => {
    const metrics = extractMetrics(bullet);
    if (!metrics.length) return;
    points.push({
      kind: "achievement",
      title: bullet.length > 80 ? `${bullet.slice(0, 77).trimEnd()}...` : bullet,
      org: b.header.org,
      startDate: b.header.start,
      endDate: b.header.end,
      text: bullet,
      skills: findSkills(bullet),
      scope: extractScope(bullet),
      metrics,
      sourceQuote: b.quotes[i] ?? bullet,
    });
  });
  return points;
}

function parseProjects(lines: string[]): DraftPoint[] {
  // Projects usually are "Name | Stack (dates)" followed by bullets; lines with no title word still count as headers here.
  const out: DraftPoint[] = [];
  let cur = null as { name: string; raw: string; bullets: string[]; quotes: string[] } | null;
  const done = () => {
    if (!cur) return;
    const header = parseHeader([cur.raw]);
    const text = cur.bullets.map((x) => `• ${x}`).join("\n");
    const name = clean(stripEdges(cur.raw.replace(DATE_RANGE, " ").split(/\s[|—–-]\s|:\s/)[0] ?? cur.name)) || cur.name;
    const year = normalizeDate(/\b(?:19|20)\d{2}\b/.exec(cur.raw)?.[0]);
    out.push({
      kind: "project", title: name, org: null, startDate: header.start ?? year, endDate: header.start ? (header.lone ? year : header.end) : year, text: text || cur.raw,
      skills: findSkills(`${cur.raw} ${text}`), scope: {}, metrics: uniqMetrics(cur.bullets.flatMap(extractMetrics)), sourceQuote: cur.raw,
    });
    cur = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const b = BULLET.exec(line);
    if (b && cur) { cur.bullets.push(clean(b[1]!)); cur.quotes.push(line); continue; }
    if (b) continue;
    if (cur && cur.bullets.length === 0 && line.length > 90) { cur.bullets.push(clean(line)); cur.quotes.push(line); continue; }
    if (cur && cur.bullets.length > 0 && !looksLikeHeader(line) && line.length > 40 && !/^[A-Z][\w .&'-]{0,40}\s[|:–—-]/.test(line)) {
      const last = cur.bullets.length - 1;
      cur.bullets[last] = clean(`${cur.bullets[last]} ${line}`);
      continue;
    }
    done();
    cur = { name: clean(line), raw: line, bullets: [], quotes: [] };
  }
  done();
  return out;
}

function parseEducation(lines: string[]): DraftPoint[] {
  const out: DraftPoint[] = [];
  let group: string[] = [];
  const flush = () => {
    if (!group.length) return;
    const raw = group.join(" ");
    group = [];
    const range = DATE_RANGE.exec(raw);
    const year = /\b((?:19|20)\d{2})\b/.exec(raw)?.[1] ?? null;
    const body = clean(raw.replace(DATE_RANGE, " ").replace(/\b(?:GPA|CGPA)\b[^|,;]*/i, " "));
    const parts = body.split(/\s*[|•·]\s*|\s+[—–]\s+|\s+-\s+|\s{2,}|,\s*(?=[A-Z]|\d{4})/).map((p) => stripEdges(clean(deglue(p)).replace(/[.]+$/, ""))).filter(Boolean);
    const schoolMatches = parts.filter((p) => SCHOOL_RE.test(p));
    const school = schoolMatches.find((p) => !DEGREE_RE.test(p)) ?? schoolMatches[schoolMatches.length - 1] ?? parts[parts.length - 1] ?? null;
    const degree = parts.find((p) => p !== school && DEGREE_RE.test(p)) ?? parts.find((p) => p !== school) ?? school;
    if (!degree) return;
    out.push({
      kind: "education", title: degree, org: school === degree ? null : school,
      startDate: range ? normalizeDate(range[1]) : null,
      endDate: range ? (isPresent(range[2]) ? null : normalizeDate(range[2])) : normalizeDate(year),
      text: raw, skills: findSkills(raw), scope: {}, metrics: [], sourceQuote: raw,
    });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const b = BULLET.exec(line);
    // "Certificate in Data Analytics | …" is a certification, not a degree: keep it out of degree groups.
    if (CERT_WORD.test(line) && !/\b(?:bachelor|master|doctor|ph\.?d|b\.?s|b\.?a|m\.?s|m\.?a|mba|diploma|high school|degree)\b/i.test(line)) { flush(); continue; }
    if (b && group.length) { group.push(clean(b[1]!)); continue; }
    if (group.length && (SCHOOL_RE.test(line) || DEGREE_RE.test(line)) && group.some((g) => SCHOOL_RE.test(g) || DEGREE_RE.test(g)) && /(?:19|20)\d{2}/.test(group.join(" "))) flush();
    group.push(clean(b ? b[1]! : line));
  }
  flush();
  return out;
}

function parseSkillLines(lines: string[]): DraftPoint[] {
  const out: DraftPoint[] = [];
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    const b = BULLET.exec(line);
    if (b) line = b[1]!;
    const cat = /^([A-Za-z][A-Za-z &/+#.-]{1,35}):\s*(.+)$/.exec(line);
    const label = cat?.[1] ? clean(cat[1]) : "Skills";
    const body = cat?.[2] ?? line;
    const items = body.split(/\s*[,;|•·]\s*|\s{2,}/).map((i) => clean(i).replace(/\([^)]*\)\s*$/, "").replace(/[.:]+$/, "")).filter((i) => i && i.length <= 40 && /[A-Za-z]/.test(i));
    const skills = normalizeSkills([...findSkills(body, { list: true }), ...items.filter((i) => i.split(" ").length <= 3)]);
    if (!skills.length) continue;
    out.push({ kind: "skill", title: label, org: null, startDate: null, endDate: null, text: skills.join(", "), skills, scope: {}, metrics: [], sourceQuote: raw.trim() });
  }
  return out;
}

function splitSections(text: string): Map<Section | "head", string[]> {
  const sections = new Map<Section | "head", string[]>();
  let current: Section | "head" = "head";
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const sec = sectionOf(line);
    if (sec) { current = sec; if (!sections.has(sec)) sections.set(sec, []); continue; }
    const bucket = sections.get(current) ?? [];
    bucket.push(line);
    sections.set(current, bucket);
  }
  return sections;
}

/** A resume's lines split for the certification finder: the licences section apart from every other section. */
export function certificationSections(text: string): CertSections {
  const sections = splitSections(text);
  return {
    certifications: sections.get("certifications") ?? [],
    others: [...sections.entries()].filter(([k]) => k !== "certifications").map(([k, lines]) => ({ lines, head: k === "head" })),
  };
}

/** Inline section markers in flat exports ("…leadership. EXPERIENCE: Senior Engineer | Acme | 2020 - 2022 …"). */
const INLINE_HEADING = /(?:^|(?<=[.;]\s))\s*((?:professional\s+|work\s+|relevant\s+)?experience|education(?:\s+and\s+certifications?)?|certifications?|licen[sc]es?|skills?)\s*:\s*/gi;

/** A resume with no section headings but inline "EXPERIENCE:" markers gets them turned into heading lines. */
function expandInlineHeadings(text: string): string {
  if (/EXPERIENCE|EDUCATION|CERTIFICATIONS?|SKILLS?/i.test(text) && !text.split("\n").some((l) => sectionOf(l))) {
    return text.replace(INLINE_HEADING, "\n$1\n");
  }
  return text;
}

/** Parse resume text into draft career points without a model. */
export function heuristicPoints(textRaw: string): DraftPoint[] {
  const expanded = expandInlineHeadings(textRaw);
  const sections = splitSections(expanded);
  const points: DraftPoint[] = [];
  const exp = sections.get("experience") ?? [];
  let roleBlocks = [...parseEntries(exp), ...parseEntries(sections.get("volunteer") ?? [])];
  // Contract work, academic appointments and section-less resumes: roles can live in the head or an unrecognised section.
  // The fallback is strict: an entry needs an organisation or dates, so prose and stray lines do not become roles.
  if (!roleBlocks.length) {
    roleBlocks = parseEntries([...(sections.get("head") ?? []), ...(sections.get("other") ?? [])])
      .filter((b) => b.header.start !== null || b.header.org !== null);
  }
  for (const b of roleBlocks) points.push(...entryToPoints("role", b));
  points.push(...parseProjects(sections.get("projects") ?? []));
  points.push(...parseEducation(sections.get("education") ?? []));
  // Licences, certifications and clinical cards: the licences section, then credentials named anywhere else in the text.
  // The expanded text is used so flat exports get their inline headings too.
  points.push(...certificationsFromSections(certificationSections(expanded)));
  points.push(...parseSkillLines(sections.get("skills") ?? []));
  return points;
}
