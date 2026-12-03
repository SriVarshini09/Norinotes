/**
 * The imported ontologies wired into matching. Everything here is data-driven from
 * @norinote/graph/ontology (ESCO v1.2.0, O*NET 31.0, the official ESCO <-> O*NET-SOC crosswalk; see
 * docs/data-sources.md for licences) and joined to the hand skill table deterministically: by
 * normalized label equality, hand labels first. The hand table always wins — alias lookups and hand
 * relations run first, the ontology only resolves what the hand table misses.
 *
 * Canonical keys stay in one space: a hand skill keeps its lower-cased name; an ESCO-only concept gets
 * the key `esco:<id>`; an O*NET technology with no hand or ESCO label of its own gets `onet:<slug>`.
 * The same real-world skill resolves to the same key whichever vocabulary named it, because equal
 * labels are joined once, when the bridge is built.
 */
import { SKILL_ENTRIES } from "@norinote/shared";
import { loadEsco, loadOnet, type EscoData, type OnetData } from "@norinote/graph/ontology";
import { PROSE_UNSAFE, handKey } from "./skills.js";

/** Same normalization everywhere in the bridge: lower case, runs of non-alphanumeric (keeping +#) become one space. */
export function ontologyKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
}

/** The canonical key for an ESCO-only skill, and its display name. */
export const escoKey = (id: string) => `esco:${id}`;
/** The canonical key for an O*NET technology the hand table and ESCO do not name. */
export const onetKey = (name: string) => `onet:${ontologyKey(name).replace(/ /g, "-")}`;

export type OntologyBridge = {
  esco: EscoData;
  onet: OnetData;
  /** normalized label -> canonical key; hand labels were written last and won theirs */
  labelToKey: Map<string, string>;
  /** hand canonical key -> the ESCO skill the label join found, when it did */
  handToEsco: Map<string, string>;
  /** canonical key -> display name for ontology-only keys */
  display: Map<string, string>;
  /** single words that may resolve on their own inside prose (knowledge terms and product words) */
  singleWordOk: Set<string>;
  /** ESCO skill id -> its ancestor ids, nearest first (memoised) */
  ancestors: Map<string, string[]>;
};

/** Words that name a kind of software, not a product: never a partial O*NET technology key on their own. */
const GENERIC_TECH_WORDS = new Set(["server", "servers", "software", "studio", "suite", "suite", "platform", "cloud", "database", "databases", "manager", "management", "language", "edition", "engine", "tools", "tool", "system", "systems", "framework", "library", "service", "services", "applications", "application", "free", "open", "source", "basic", "professional", "developer"]);

let bridgeCache: OntologyBridge | null = null;

/** Labels a posting's prose must not resolve to on their own: one lowercase English word with no technical spelling. */


/**
 * The bridge between the hand table and the two ontologies, built once. Every vocabulary writes its
 * labels into one lookup in a fixed order — ESCO, then O*NET, then the hand table — so a label several
 * sources share resolves to the same key whoever mentioned it, and the hand table's key wins.
 */
export function ontologyBridge(): OntologyBridge {
  if (bridgeCache) return bridgeCache;
  const esco = loadEsco();
  const onet = loadOnet();

  const labelToKey = new Map<string, string>();
  /** labels that may fire on a single word inside prose: O*NET product words and ESCO knowledge terms */
  const singleWordOk = new Set<string>();
  const escoOnly = new Map<string, string>();
  const handToEsco = new Map<string, string>();
  const display = new Map<string, string>();

  const put = (label: string, key: string, name: string, force: boolean) => {
    const k = ontologyKey(label);
    if (!k || (!force && labelToKey.has(k))) return;
    labelToKey.set(k, key);
    display.set(key, name);
  };

  for (const skill of esco.skills.values()) {
    // Groups stay in the hierarchy for relations but out of the label index: their names ("skills",
    // "transversal skills") are ordinary prose, not requirement terms.
    if (skill.type === "group") continue;
    const putEsco = (label: string) => {
      const k = ontologyKey(label);
      if (k && !escoOnly.has(k)) escoOnly.set(k, skill.id);
      put(label, escoKey(skill.id), titleCase(skill.label), false);
    };
    putEsco(skill.label);
    const stem = skill.label.match(/^(.*?)\s*\([^)]*\)$/)?.[1]?.trim();
    if (stem) putEsco(stem);
    for (const alt of skill.alt) putEsco(alt);
    // ESCO knowledge terms ("SQL", "SaaS", "blockchain") are noun-like and safe on one word; ESCO
    // skill/competence labels ("communication", "upsell") only fire in prose as a phrase of two or
    // more words, so ordinary sentences do not resolve to them.
    if (skill.type === "knowledge") {
      for (const label of [skill.label, ...skill.alt]) {
        const parts = ontologyKey(label).split(" ");
        if (parts.length === 1 && parts[0]!.length >= 3) singleWordOk.add(parts[0]!);
      }
    }
  }
  // O*NET technology skills: only the Hot Technology rows. O*NET flags those as the technologies that
  // matter in postings today; the rest of the file is dominated by niche product names whose words
  // collide with ordinary prose ("Neurobehavioral Systems Presentation...") and would map requirements
  // to nothing real.
  for (const rows of onet.technologySkills.values()) {
    for (const t of rows) {
      if (!t.hot) continue;
      const parts = ontologyKey(t.n).split(" ");
      if (parts.length > 4) continue;
      put(t.n, onetKey(t.n), t.n, false);
      // A bare product word ("OpenShift" for "Red Hat OpenShift") also resolves, unless it is generic
      // or an ordinary word the hand table already guards ("Excel").
      const last = parts[parts.length - 1]!;
      if (parts.length >= 2 && last.length >= 4 && !GENERIC_TECH_WORDS.has(last) && !PROSE_UNSAFE.has(last)) {
        put(last, onetKey(t.n), t.n, false);
        singleWordOk.add(last);
      }
    }
  }
  for (const e of SKILL_ENTRIES) {
    put(e.name, handKey(e.name), e.name, true);
    for (const s of e.synonyms) if (!s.startsWith("~")) put(s, handKey(e.name), e.name, true);
  }

  // The label join, hand -> ESCO: a hand skill whose name or alias is an ESCO label maps to that ESCO
  // concept, so relations can cross between the two vocabularies. Several ESCO concepts may share a
  // label; the first by id wins, which keeps the join deterministic.
  for (const e of SKILL_ENTRIES) {
    const ids = escoLabels(escoOnly, e.name, e.synonyms);
    if (ids[0]) handToEsco.set(handKey(e.name), ids[0]);
  }

  bridgeCache = { esco, onet, labelToKey, handToEsco, display, singleWordOk, ancestors: new Map() };
  return bridgeCache;
}

/** ESCO skill ids (if any) that carry one of the hand skill's labels. */
function escoLabels(escoOnly: Map<string, string>, name: string, synonyms: readonly string[]): string[] {
  const out: string[] = [];
  const push = (label: string) => {
    const id = ontologyKey(label) ? escoOnly.get(ontologyKey(label)) : undefined;
    if (id && !out.includes(id)) out.push(id);
  };
  push(name);
  for (const s of synonyms) if (!s.startsWith("~")) push(s);
  return out;
}

/** ESCO ancestors of a canonical key, nearest first: through the hand join for hand keys, direct for esco: keys. */
export function ontologyAncestors(key: string, bridge: OntologyBridge): string[] {
  const escoId = key.startsWith("esco:") ? key.slice(5) : bridge.handToEsco.get(key);
  return escoId ? ancestorsOfId(escoId, bridge) : [];
}

function ancestorsOfId(escoId: string, bridge: OntologyBridge): string[] {
  const cached = bridge.ancestors.get(escoId);
  if (cached) return cached;
  const out: string[] = [];
  const visit = (id: string) => {
    for (const p of bridge.esco.skills.get(id)?.parents ?? []) {
      if (!out.includes(p)) { out.push(p); visit(p); }
    }
  };
  visit(escoId);
  bridge.ancestors.set(escoId, out);
  return out;
}

/** "use software design patterns" -> "Use Software Design Patterns": display only. */
function titleCase(label: string): string {
  return label.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// ---- finding ontology skills in free text -----------------------------------------------------------------------------

const MAX_TOKENS = 12_000;

/** Words of a text, [A-Za-z0-9+#] runs; everything else separates. */
function tokens(text: string): string[] {
  if (text.length > 4_000) text = text.slice(0, 4_000);
  return text.match(/[A-Za-z0-9+#]+/g) ?? [];
}

/**
 * Skills the ontologies name inside a text, as canonical keys, in order of first (longest-phrase)
 * mention. Runs an n-gram lookup (phrases of up to 4 words) over every label the bridge indexed, so
 * "Experience with Apache Airflow and OpenShift" resolves both words even when the hand table knows
 * neither. Hand-table hits are not produced here: the hand scan runs first and wins.
 */
export function ontologySkillsInText(text: string, bridge: OntologyBridge): string[] {
  const words = tokens(text);
  if (words.length === 0 || words.length > MAX_TOKENS) return [];
  const out: string[] = [];
  const at = (i: number, n: number) => {
    const key = bridge.labelToKey.get(ontologyKey(words.slice(i, i + n).join(" ")));
    if (!key) return null;
    // A single word only resolves when the vocabulary says it is safe in prose.
    if (n === 1 && !bridge.singleWordOk.has(ontologyKey(words[i]!))) return null;
    return key;
  };
  for (let i = 0; i < words.length; i++) {
    // Longest phrase at this position wins, so "machine learning" is one skill, not "machine" + "learning".
    for (const n of [4, 3, 2, 1]) {
      if (i + n > words.length) continue;
      const key = at(i, n);
      if (key && !out.includes(key)) { out.push(key); break; }
    }
  }
  return out;
}

/** Canonical key for a skill as written, through the ontology only (the alias table has already missed). */
export function ontologyCanonical(raw: string, bridge: OntologyBridge): string | null {
  // A disambiguating parenthetical ("Python (computer programming)") maps through its stem first:
  // the stem is what a posting or resume would have written.
  const stem = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (stem && stem !== raw) {
    const viaStem = bridge.labelToKey.get(ontologyKey(stem));
    if (viaStem) return viaStem;
  }
  const key = ontologyKey(raw);
  if (!key) return null;
  return bridge.labelToKey.get(key) ?? null;
}

// ---- relations through the ontologies ---------------------------------------------------------------------------------

/**
 * Relation between two canonical skills through the ontology ladder, with the hand table's thresholds:
 * 1 same concept; 0.75 `have` is a specific kind of `want`; 0.4 `have` is the broader field; 0.5
 * siblings under a specific ESCO group; 0.25 siblings under a broad one. Null when the ontology has no
 * opinion — either side has no ESCO identity, or they share no parent — so the hand answer stands.
 */
export function ontologyRelation(want: string, have: string, bridge: OntologyBridge): number | null {
  const wantEsco = want.startsWith("esco:") ? want.slice(5) : bridge.handToEsco.get(want);
  const haveEsco = have.startsWith("esco:") ? have.slice(5) : bridge.handToEsco.get(have);
  if (!wantEsco || !haveEsco) return null;
  if (wantEsco === haveEsco) return 1;
  const wantUp = ontologyAncestors(want, bridge);
  const haveUp = ontologyAncestors(have, bridge);
  if (haveUp.includes(wantEsco)) return 0.75;
  if (wantUp.includes(haveEsco)) return 0.4;
  const wantDirect = bridge.esco.skills.get(wantEsco)?.parents ?? [];
  const haveDirect = bridge.esco.skills.get(haveEsco)?.parents ?? [];
  const shared = wantDirect.filter((p) => haveDirect.includes(p));
  if (shared.length === 0) return null;
  // A shared group near the pillar roots is broad (two programming languages); deeper down the
  // hierarchy it is specific (two kinds of database).
  const broad = shared.every((p) => ancestorsOfId(p, bridge).length <= 1);
  return broad ? 0.25 : 0.5;
}

// ---- seniority: the O*NET Job Zone of an occupation -------------------------------------------------------------------

/** Title words that say level, not function: stripped before looking the occupation up. */
const SENIORITY_WORDS =
  /\b(?:senior|snr|jr|junior|staff|principal|lead|head|chief|entry[ -]level|associates?|mid[ -]level|mid|interns?|internship|trainees?|graduates?|assistants?|deputy|executives?|directors?|managers?|vp|vice presidents?|volunteers?|freelance|contract)\b|\b[ivx]+\b/gi;

/**
 * The Job Zone (1-5) of the occupation a job title most likely names, or null when no O*NET occupation
 * matches. Lookup is exact on the normalized title (seniority words stripped); when several
 * occupations match, the zone most of them carry wins, ties to the lower zone. Deterministic.
 */
export function jobZoneForTitle(title: string | null | undefined, bridge: OntologyBridge = ontologyBridge()): number | null {
  if (!title) return null;
  const clean = (t: string) => ontologyKey(t.replace(SENIORITY_WORDS, " "));
  const query = clean(title);
  if (!query) return null;
  // O*NET titles are plural ("Marketing Managers"); a posting writes the singular and its own level
  // words. Look the level-stripped title up as written, plural and singular, then the full title the
  // same way; official O*NET titles beat alternate titles when both match.
  const full = ontologyKey(title);
  const lookup = (q: string) => bridge.onet.socIdsByTitle.get(q) ?? [];
  const candidates = [
    ...lookup(query), ...query.endsWith("s") ? [] : lookup(`${query}s`),
    ...full !== query ? [...lookup(full), ...full.endsWith("s") ? [] : lookup(`${full}s`)] : [],
  ];
  const unique = [...new Set(candidates)];
  if (unique.length === 0) return null;
  const official = unique.filter((soc) => {
    const t = ontologyKey(bridge.onet.occupations.get(soc)?.title ?? "");
    return t === query || t === full || t.replace(/s$/, "") === query.replace(/s$/, "") || t.replace(/s$/, "") === full.replace(/s$/, "");
  });
  const chosen = official.length > 0 ? official : unique;
  const zones = chosen.map((soc) => bridge.onet.occupations.get(soc)?.zone ?? null).filter((z): z is number => z !== null);
  if (zones.length === 0) return null;
  const counts = new Map<number, number>();
  for (const z of zones) counts.set(z, (counts.get(z) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
}

