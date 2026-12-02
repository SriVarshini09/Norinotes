/**
 * Applications on companies whose hiring runs on their own careers site (job atsType "careers-site": no ATS, the form
 * lives on an arbitrary company domain). The driver is selected by the job's atsType, never by the URL alone, so it
 * cannot hijack anything. From the posting it walks with the shared careers walk (careers.ts: robots.txt checked for
 * every page, Apply links and buttons followed, the page classified) and then:
 *
 *   - a form of the company's own: the generic flow (fillFlow: files, text in one round trip, comboboxes and choice
 *     groups, read-back, validation scan with one fix, revealed follow-ups, a multi-page loop). Every answer comes from
 *     the prepared plan, the profile slots and the recipe strategies — no model call per field, and a required question
 *     without an answer is a pending question, never a guess;
 *   - a page of a job system Norinote has a driver for (Lever, Ashby, Workday, a Greenhouse page, a parking stub): handed
 *     to that driver for fill and submit;
 *   - a sign-in or create-account step: one step left (needs_user kind "account"), which the runner parks as
 *     ready_to_finish — the person signs in themselves, as on Workday. Nori never types a password;
 *   - a bot check is a captcha for the person, a refusal is blocked, a gone posting fails, a robots.txt refusal parks.
 */
import type { Page } from "playwright";
import { followToForm } from "../careers.js";
import { runScript, PASSWORD_SCRIPT } from "../dom.js";
import { ACCOUNT_REASON, BLOCKED_REASON, CAPTCHA_REASON, fillFlow, submitFlow } from "../flow.js";
import type { Driver, DriverContext, DriverName, FillResult, NeedsUserKind } from "../types.js";
import { greenhouseHostedDriver } from "./greenhouse.js";
import { ashbyDriver } from "./ashby.js";
import { leverDriver } from "./lever.js";
import { POSTING_GONE_REASON, otherSystemReason, OWN_FORM_REASON, ROBOTS_REASON } from "./career-site.js";
import { icimsDriver, smartRecruitersDriver, workableDriver } from "./stubs.js";
import { workdayDriver } from "./workday.js";
import { parseHttpUrl } from "./util.js";

/** Why a walk that reached no form at all parks the application: the person applies there. */
export const NO_FORM_REASON = "Nori couldn't find an application form on this company's careers site. Open the posting and apply there.";
/** The company page embeds another system's form in an iframe; the careers-site driver does not fill embeds. */
export const EMBEDDED_FORM_REASON = "The company's careers page embeds another system's application form, which Nori doesn't fill here. Open the posting and apply there.";

/** The job systems a careers-site walk hands its page to, by URL (the same set the Greenhouse walk delegates to). */
const DELEGATES: readonly Driver[] = [
  greenhouseHostedDriver, leverDriver, ashbyDriver, workdayDriver, smartRecruitersDriver, workableDriver, icimsDriver,
];

const detect = (url: string): DriverName | null => DELEGATES.find((d) => d.detect(url))?.name ?? null;

/** Which driver (if any) took the fill, so submit goes to the same one, on the same page, in the same run. */
const delegated = new WeakMap<Page, { driver: Driver; ctx: DriverContext }>();

/** A sign-in or create-account page: a visible password box, or the page's own address. Never typed. */
async function onAccountWall(page: Page): Promise<boolean> {
  if (await runScript<boolean>(page, PASSWORD_SCRIPT).catch(() => false)) return true;
  return /\/(log-?in|sign-?in|signin|register|create-?account)(\/|$)/i.test(parseHttpUrl(page.url())?.pathname ?? "");
}

/** Fill one application on a company's own careers site, in one pass. */
async function fillCareersSite(page: Page, ctx: DriverContext): Promise<FillResult> {
  const started = Date.now();
  delegated.delete(page);
  let site = await followToForm(page, ctx.applyUrl, { detect, onEvent: ctx.onEvent });
  // In a Finish session the person passes a bot check in the live view; then the walk starts again, once.
  if (site.kind === "captcha" && ctx.handoff && (await ctx.handoff("captcha"))) {
    site = await followToForm(page, ctx.applyUrl, { detect, onEvent: ctx.onEvent });
  }
  ctx.onEvent("career_site", `Company careers site: ${site.kind}`, { kind: site.kind, driver: site.driver, system: site.system, hops: site.hops, fields: site.fields, url: site.url, status: site.status },
    site.kind === "known_ats" || site.kind === "custom_form" ? "info" : "warn");
  const park = (kind: NeedsUserKind, reason: string): FillResult =>
    ({ status: "needs_user", formUrl: site.url, fields: [], files: [], pending: [], needsUser: { kind, reason }, durationMs: Date.now() - started });
  switch (site.kind) {
    case "known_ats": {
      const driver = DELEGATES.find((d) => d.name === site.driver);
      if (!driver) return park("unsupported", otherSystemReason(site.driver ?? "another job system"));
      const next = { ...ctx, applyUrl: site.url };
      delegated.set(page, { driver, ctx: next });
      return driver.fill(page, next);
    }
    case "custom_form": {
      // A login or register page the walk ended on: the person's step, never typed.
      if (await onAccountWall(page)) {
        ctx.onEvent("needs_user", "The application asks for a sign-in or an account; Nori never creates one", { url: site.url }, "warn");
        return park("account", ACCOUNT_REASON);
      }
      const next = { ...ctx, applyUrl: site.url };
      const fill = await fillFlow(page, next, { name: "careers-site", formUrl: () => null });
      // A "form" that cannot be filled, or that filled without a resume upload or with under 3 fields, is a search box
      // or a newsletter sign-up, never something to send.
      if (fill.status === "failed" || (fill.status === "filled" && (fill.files.length === 0 || fill.fields.length < 3))) {
        ctx.onEvent("unsupported_form", OWN_FORM_REASON, { url: site.url }, "warn");
        return park("unsupported", OWN_FORM_REASON);
      }
      return fill;
    }
    case "no_form": {
      // A login page the walk ended on reads as no form (its password box is not an application field).
      if (await onAccountWall(page)) return park("account", ACCOUNT_REASON);
      ctx.onEvent("unsupported_form", NO_FORM_REASON, { url: site.url }, "warn");
      return park("unsupported", NO_FORM_REASON);
    }
    case "captcha": return park("captcha", CAPTCHA_REASON);
    case "blocked": return park("blocked", BLOCKED_REASON);
    case "robots": return park("unsupported", ROBOTS_REASON);
    case "other_ats": return park("unsupported", otherSystemReason(site.system ?? "another job system"));
    case "greenhouse_iframe": return park("unsupported", EMBEDDED_FORM_REASON);
    case "dead": return { status: "failed", formUrl: site.url, fields: [], files: [], pending: [], error: POSTING_GONE_REASON, durationMs: Date.now() - started };
  }
}

export const careersSiteDriver: Driver = {
  name: "careers-site",
  // Never by URL: the posting can sit on any company domain, so `driverForPosting` picks this driver from the
  // job's stored ATS (followsCompanySite marks it as one that walks a company page).
  detect: () => false,
  followsCompanySite: () => true,
  // The form's own address is not known ahead of the walk; prepare reads the posting page itself.
  formUrl: () => null,
  fill: fillCareersSite,
  submit(page, ctx) {
    const d = delegated.get(page);
    return d ? d.driver.submit(page, d.ctx) : submitFlow(page, ctx, { name: "careers-site" });
  },
};
