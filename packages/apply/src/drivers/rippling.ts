/**
 * Rippling's ATS (`ats.rippling.com/{company}/jobs/{id}`), which a company's own careers page links to. There is no
 * filling API (the board API reads postings only, checked 2 Nov 2026), so the form is filled in the browser with the
 * shared flow: the posting's page carries an "Apply now" button that opens the application form on the same page, and the
 * fields come from the prepared plan, the profile and the recipe cache. A required question nobody can answer becomes a
 * pending question, never a guess.
 *
 * The form renders each field with a fresh random `name` on every load, so nothing on it is a stable key: the driver's
 * enrichment relabels the fields the widget marks with placeholder text ("Search", "Select...", "textbox", "Total 0 file
 * selected") from the label heading the block carries, and rewrites every key to the question's stable id. Its selects
 * are comboboxes the generic filler already handles, and its location autocomplete is the shared location strategy once
 * the field is tagged.
 */
import type { Page } from "playwright";
import { fillFlow, submitFlow, type FlowOptions } from "../flow.js";
import { runScript } from "../dom.js";
import { comboboxOptionTexts, discoverFields, PREFERRED_FORM_SELECTORS, questionId, type DiscoveredField } from "../form.js";
import type { Driver } from "../types.js";
import { parseHttpUrl } from "./util.js";

const RIPPLING_HOST = /(^|\.)ats\.rippling\.com$/i;
const LOCALE = /^[a-z]{2}-[A-Za-z]{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when the URL points at a Rippling ATS posting: `/{company}/jobs/{uuid}`, with or without a locale prefix. A board
 * index (`/{company}` alone) is not a posting.
 */
export function ripplingSite(url: string): { company: string; id: string } | null {
  const u = parseHttpUrl(url);
  if (!u || !RIPPLING_HOST.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts[0] && LOCALE.test(parts[0]!)) parts.shift();
  const [company, seg, id] = parts;
  if (!company || seg !== "jobs" || !id) return null;
  return UUID.test(id) ? { company, id } : null;
}

/** The application form's own address: the posting's page itself (the Apply opens the form on it). */
export function ripplingFormUrl(url: string): string | null {
  return ripplingSite(url) ? url : null;
}

/**
 * The labels the widgets put on their fields, which say what the widget is, not what the field asks. The enrichment
 * replaces them with the text heading the field's block, and relabels an upload from its section ("Résumé", "Cover
 * letter").
 */
const BAD_LABEL = /^(total \d+ file selected|drop or select|choose file|search|select\.{1,3}|textbox|attach|upload|browse)$/i;

const LABELS_SCRIPT = String.raw`function (sels) {
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function visible(el) {
    if (!el || !el.isConnected) return false;
    var s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) return false;
    return true;
  }
  var FIELD_SEL = 'input:not([type=hidden]),textarea,select';
  function walkLabel(el) {
    var node = el;
    for (var depth = 0; node && node !== document.body && depth < 10; depth++) {
      var sib = node.previousElementSibling;
      while (sib) {
        var t = (visible(sib) && !sib.matches('input,select,textarea,button') && !sib.querySelector(FIELD_SEL)) ? clean(sib.textContent) : '';
        if (t && t.length <= 90 && !/^(total \d+ file selected|drop or select|choose file|search|select\.{1,3}|textbox)$/i.test(t)) return t;
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
    }
    return '';
  }
  return sels.map(function (sel) {
    var el; try { el = document.querySelector(sel); } catch (e) { el = null; }
    if (!el) return null;
    var label = walkLabel(el);
    var auto = el.getAttribute('aria-autocomplete') === 'list' && el.getAttribute('aria-haspopup') === 'listbox';
    return { label: label, autocomplete: auto, required: el.getAttribute('aria-required') === 'true' };
  });
}`;

/**
 * Fold the enrichment over the discovered fields: better labels from the block headings, the dialing-code picker (a
 * combobox the widgets left labelled "Search") tagged as the phone country, the location autocomplete tagged, and every
 * key rewritten to the question's stable id (Rippling generates a fresh random name per page load, so the field's own
 * name identifies nothing across loads).
 */
export async function ripplingFields(page: Page, fields: DiscoveredField[]): Promise<DiscoveredField[]> {
  const info = await runScript<{ label: string; autocomplete: boolean; required: boolean }[]>(page, LABELS_SCRIPT, fields.map((f) => f.selector)).catch(() => []);
  const seen = new Set<string>();
  for (const [i, f] of fields.entries()) {
    const e = info[i];
    const bad = !f.label || BAD_LABEL.test(f.label);
    if (e) {
      if (e.autocomplete && /location|^city\b/i.test(f.label) && f.widget !== "location") f.widget = "location";
      if (f.required === false && e.required === true && f.kind === "select") f.required = true;
    }
    // An unlabelled combobox whose list is dial codes is the phone-country picker: read its options to tell.
    if (bad && f.widget === "combobox" && f.kind === "select") {
      const options = await comboboxOptionTexts(page, f.selector).catch(() => []);
      if (options.filter((o) => /^\+\d{1,3}\b/.test(o)).length >= 5) {
        f.group = "phone_country";
        f.label = "Phone country code";
        f.widget = "phone-country";
        f.options = options;
      } else if (bad && e?.label) f.label = e.label.replace(/\*+$/, "").trim() || f.label;
      if (options.length && !f.options?.length) f.options = options;
    } else if (bad && e?.label) {
      f.label = e.label.replace(/\*+$/, "").trim() || f.label;
    }
    // A stable key: the question's own id from its label, unique within the form. A repeat label keeps the first key.
    const stable = questionId(f.label);
    f.key = seen.has(stable) ? f.key ?? `${stable}-${i}` : stable;
    seen.add(stable);
  }
  return fields;
}

/**
 * Read the form without filling: open the posting, click its "Apply now" (the form opens on the same page) when the page
 * does not show it yet, and discover with the enrichment. Used at prepare time, so the answer plan covers the questions
 * the form asks before the click.
 */
async function readRipplingForm(page: Page, url: string): Promise<DiscoveredField[]> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  await page.locator("input:not([type=hidden]), textarea, button").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
  const deny = page.getByRole("button", { name: /^(deny|decline|reject)( all)?( cookies)?$/i }).first();
  if (await deny.isVisible().catch(() => false)) await deny.click({ timeout: 2000 }).catch(() => {});
  const apply = page.getByRole("button", { name: /^\s*apply\b/i }).first();
  const formUp = await page.locator("form input:not([type=hidden]), form textarea").first().isVisible().catch(() => false);
  if (!formUp && await apply.isVisible().catch(() => false)) {
    await apply.click({ timeout: 5000 }).catch(() => {});
    await page.locator("form input:not([type=hidden]), form textarea").first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  }
  await page.waitForTimeout(500);
  const fields = await discoverFields(page, PREFERRED_FORM_SELECTORS, { comboOptions: true });
  return ripplingFields(page, fields);
}

const flow: FlowOptions = {
  name: "rippling",
  formUrl: ripplingFormUrl,
  enrich: ripplingFields,
};

export const ripplingDriver: Driver = {
  name: "rippling",
  detect: (url) => ripplingSite(url) !== null,
  formUrl: ripplingFormUrl,
  fill: (page, ctx) => fillFlow(page, ctx, flow),
  submit: (page, ctx) => submitFlow(page, ctx, flow),
  readForm: readRipplingForm,
};
