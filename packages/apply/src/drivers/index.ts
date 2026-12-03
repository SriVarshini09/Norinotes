import type { Page } from "playwright";
import type { Driver, DriverContext, FillResult, UnknownFormHandler } from "../types.js";
import { ashbyDriver } from "./ashby.js";
import { careersSiteDriver } from "./careers-site.js";
import { ashbyOffSite } from "../careers.js";
import { withCareerSites } from "./career-site.js";
import { greenhouseHostedDriver } from "./greenhouse.js";
import { leverDriver } from "./lever.js";
import { icimsDriver, smartRecruitersDriver } from "./stubs.js";
import { ripplingDriver } from "./rippling.js";
import { workableDriver } from "./workable.js";
import { workdayDriver } from "./workday.js";

export { greenhouseHostedDriver, greenhouseFormUrl } from "./greenhouse.js";
export { EMBEDDED_GREENHOUSE_FLAG, onCareerSite, withCareerSites } from "./career-site.js";
export { leverDriver, leverFormUrl } from "./lever.js";
export { ashbyDriver, ashbyFormUrl } from "./ashby.js";
export { smartRecruitersDriver, icimsDriver, NOT_YET_REASON } from "./stubs.js";
export { workableDriver, workableFormUrl, workableSite } from "./workable.js";
export { ripplingDriver, ripplingFormUrl, ripplingSite, ripplingFields } from "./rippling.js";
export { careersSiteDriver, NO_FORM_REASON } from "./careers-site.js";
export { workdayDriver, workdaySite, workdayApplyUrl, readWorkdayStep, workdayFields, WORKDAY_REASON, WORKDAY_SIGN_IN_REASON } from "./workday.js";

const PARKED: readonly Driver[] = [smartRecruitersDriver, icimsDriver];
/**
 * Ashby, following a posting kept on the company's own careers site (its Apply link, or the Ashby form it embeds) and
 * on to the form wherever it lands: Ashby itself, a Greenhouse page, Lever, Workday, or a parking stub.
 */
export const ashbyCompanyDriver: Driver = withCareerSites(ashbyDriver, [greenhouseHostedDriver, leverDriver, workdayDriver, ...PARKED], { follow: ashbyOffSite });
/** Greenhouse, following a posting to the company's careers site and on to Lever, Ashby, Workday or a parking stub. */
export const greenhouseDriver: Driver = withCareerSites(greenhouseHostedDriver, [leverDriver, ashbyCompanyDriver, workdayDriver, ...PARKED]);

/** Drivers that fill forms (Workday fills its wizard and parks its sign-in page as one step left; careers-site fills a
 *  company's own form, picked from the job's stored ATS by driverForPosting), then the typed stubs. The careers-site
 *  driver never matches a URL, so it can never take one another system owns. */
export const DRIVERS: readonly Driver[] = [greenhouseDriver, leverDriver, ashbyCompanyDriver, workdayDriver, workableDriver, ripplingDriver, careersSiteDriver, ...PARKED];

/** The driver for an apply URL, or null when no driver recognises it. */
export function detectDriver(url: string, drivers: readonly Driver[] = DRIVERS): Driver | null {
  return drivers.find((d) => d.detect(url)) ?? null;
}

/**
 * The driver for a posting: the one its address names, else the one the job's stored ATS names when that driver walks
 * company pages (an Ashby posting kept on a company careers site has no job system in its address).
 */
export function driverForPosting(applyUrl: string, atsType: string | null | undefined, drivers: readonly Driver[] = DRIVERS): Driver | null {
  return detectDriver(applyUrl, drivers) ?? (atsType ? drivers.find((d) => d.name === atsType && d.followsCompanySite) ?? null : null);
}

export const UNSUPPORTED_FORM_REASON = "This form type is not supported yet";

/** Default fallback: parks the application with the person. A future AI browser agent replaces it (AiBrowserFallback). */
export const defaultUnknownFormHandler: UnknownFormHandler = {
  async handle(_page: Page, ctx: DriverContext): Promise<FillResult> {
    ctx.onEvent("unsupported_form", UNSUPPORTED_FORM_REASON, { url: ctx.applyUrl }, "warn");
    return {
      status: "needs_user", formUrl: null, fields: [], files: [], pending: [],
      needsUser: { kind: "unsupported", reason: UNSUPPORTED_FORM_REASON }, durationMs: 0,
    };
  },
};
