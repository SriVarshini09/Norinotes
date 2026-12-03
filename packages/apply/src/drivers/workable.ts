/**
 * Workable's public application form (`apply.workable.com/{account}/j/{code}/apply`, and the legacy `{company}.workable.com
 * boards). Workable has no filling API (its application endpoint needs a partner token, checked 2 Nov 2026), so the form is
 * filled in the browser with the shared flow: the fields come from the prepared plan, the profile and the recipe cache, and
 * a required question nobody can answer becomes a pending question, never a guess.
 *
 * The form is one page (First/Last/Email/Phone, an optional address block, the resume upload, the employer's custom
 * questions) under a "Submit application" button; Workable renders it with client-side React and no `<form>` element, which
 * the generic discovery handles by falling back to the page. Where a board needs it, the driver's own enrichment relabels
 * the resume upload from its section heading.
 */
import type { Page } from "playwright";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { runScript } from "../dom.js";
import { discoverFields, PREFERRED_FORM_SELECTORS, type DiscoveredField } from "../form.js";
import type { Driver } from "../types.js";
import { parseHttpUrl } from "./util.js";

const WORKABLE_HOST = /(^|\.)workable\.com$/i;
/** Path segments that are never a posting: the board root, the API, static assets, info pages. */
const NON_JOB = /^(api|static|assets|_next|jobseekers|jobs)$/i;

/**
 * The application form's own address for a posting: Workable serves the form at `/{account}/j/{code}/apply` (a plain
 * `/j/{code}` short link redirects to the account's job page first). The legacy `{company}.workable.com/jobs/{id}` boards
 * take `/apply` under the posting too. Null for a board index, the API or a static path.
 */
export function workableFormUrl(url: string): string | null {
  const u = parseHttpUrl(url);
  if (!u || !WORKABLE_HOST.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length && NON_JOB.test(parts[0]!)) return null;
  if (u.hostname.toLowerCase() === "apply.workable.com") {
    const m = /^\/(?:[^/]+\/)?j\/([0-9A-Za-z]+)\/?$/.exec(u.pathname);
    if (!m) return null;
    u.pathname = `${u.pathname.replace(/\/+$/, "")}/apply`;
    u.hash = "";
    return u.toString();
  }
  const m = /^\/jobs\/([0-9A-Za-z-]+)\/?$/.exec(u.pathname);
  if (!m) return null;
  // The legacy boards render the form on the posting page itself; there is no separate apply address to derive.
  return null;
}

/**
 * True when this URL points at a Workable posting: a `j/{code}` path on apply.workable.com (with or without the account),
 * or a `{company}.workable.com/jobs/{id}` legacy board. A board index or the API is not a posting.
 */
export function workableSite(url: string): boolean {
  const u = parseHttpUrl(url);
  if (!u || !WORKABLE_HOST.test(u.hostname)) return false;
  const parts = u.pathname.split("/").filter(Boolean);
  if (!parts.length) return false;
  if (u.hostname.toLowerCase() === "apply.workable.com") return /^\/(?:[^/]+\/)?j\/[0-9A-Za-z]+\/?$/.test(u.pathname);
  return /^\/jobs\/[0-9A-Za-z-]+/.test(u.pathname);
}

/**
 * The resume upload is a file input labelled by its widget ("Choose file"); its section heading carries the real name
 * ("Résumé", "CV"). Relabel it so the plan and the receipt read like the form does.
 */
const FILE_SECTION_SCRIPT = String.raw`function (sels) {
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    var s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) return false;
    return true;
  }
  var RE = /resume|résumé|\bcv\b|curriculum vitae/i;
  return sels.map(function (sel) {
    var el; try { el = document.querySelector(sel); } catch (e) { el = null; }
    if (!el) return null;
    var node = el;
    for (var depth = 0; node && node !== document.body && depth < 10; depth++) {
      var sib = node.previousElementSibling;
      while (sib) {
        var t = visible(sib) ? clean(sib.textContent) : '';
        if (t && t.length <= 200 && RE.test(t)) return t;
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
    }
    return null;
  });
}`;

export async function workableFields(page: Page, fields: DiscoveredField[]): Promise<DiscoveredField[]> {
  const files = fields.filter((f) => f.kind === "file");
  if (!files.length) return fields;
  const headings = await runScript<(string | null)[]>(page, FILE_SECTION_SCRIPT, files.map((f) => f.selector)).catch(() => []);
  for (const [i, f] of files.entries()) {
    const h = headings[i];
    if (h && /resume|résumé|\bcv\b|curriculum vitae/i.test(h)) f.label = "Resume/CV";
  }
  return fields;
}

const flow: FlowOptions = {
  name: "workable",
  formUrl: workableFormUrl,
  enrich: workableFields,
  // The apply page is one client-rendered page with no <form> element; the shared flow's generic reveal finds nothing to
  // click and the discovery falls back to the page body.
  firstField: "input:not([type=hidden]), textarea",
};

/** Read the form without filling: open the apply page, decline cookies, discover with the enrichment. */
async function readWorkableForm(page: Page, url: string): Promise<DiscoveredField[]> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  await page.locator("input:not([type=hidden]), textarea").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
  const deny = page.getByRole("button", { name: /^(deny|decline|reject)( all)?( cookies)?$/i }).first();
  if (await deny.isVisible().catch(() => false)) await deny.click({ timeout: 2000 }).catch(() => {});
  const fields = await discoverFields(page, PREFERRED_FORM_SELECTORS, { comboOptions: true });
  return workableFields(page, fields);
}

export const workableDriver: Driver = {
  name: "workable",
  detect: (url) => workableSite(url),
  formUrl: workableFormUrl,
  fill: (page, ctx) => fillFlow(page, ctx, flow),
  submit: (page, ctx) => submitFlow(page, ctx, flow),
  readForm: readWorkableForm,
};
