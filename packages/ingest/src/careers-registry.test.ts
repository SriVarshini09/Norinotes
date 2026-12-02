import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies } from "@norinote/db";
import { createTestDb, type TestDb } from "@norinote/db/testing";
import { careersSiteDomainTaken, ensureCareersSiteCompany } from "./careers-registry.js";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
beforeEach(async () => {
  await t.db.delete(companies);
});

describe("careersSiteDomainTaken", () => {
  it("sees the domain in companies.domain, with or without www", async () => {
    await t.db.insert(companies).values({ atsType: "lever", atsToken: "acme", name: "Acme", domain: "acme.com" });
    expect(await careersSiteDomainTaken(t.db, "acme.com")).toBe(true);
    expect(await careersSiteDomainTaken(t.db, "www.acme.com")).toBe(true);
    expect(await careersSiteDomainTaken(t.db, "acme.org")).toBe(false);
  });

  it("sees the host inside a registry token, on any job system", async () => {
    await t.db.insert(companies).values({ atsType: "careers-site", atsToken: "https://acme.com/careers", name: "Acme" });
    expect(await careersSiteDomainTaken(t.db, "acme.com")).toBe(true);
    expect(await careersSiteDomainTaken(t.db, "www.acme.com")).toBe(true);
  });

  it("refuses nothing for an empty or unusable domain", async () => {
    expect(await careersSiteDomainTaken(t.db, "")).toBe(false);
    expect(await careersSiteDomainTaken(t.db, "nohost")).toBe(false);
  });
});

describe("ensureCareersSiteCompany", () => {
  it("creates a candidate row from the careers URL, and is idempotent", async () => {
    const first = await ensureCareersSiteCompany(t.db, { url: "https://Careers.Initech.Example/jobs?utm_source=x", name: "Initech" });
    expect(first).toMatchObject({
      token: "https://careers.initech.example/jobs", name: "Initech", domain: "careers.initech.example", created: true,
    });
    const [row] = await t.db.select().from(companies);
    expect(row).toMatchObject({
      atsType: "careers-site", atsToken: "https://careers.initech.example/jobs", name: "Initech",
      domain: "careers.initech.example", host: "careers.initech.example", status: "candidate", discoveredVia: "url",
    });
    const again = await ensureCareersSiteCompany(t.db, { url: "https://careers.initech.example/jobs", name: "Initech" });
    expect(again).toMatchObject({ id: first?.id, created: false });
    expect(await t.db.select().from(companies)).toHaveLength(1);
  });

  it("falls back to a name and domain from the URL", async () => {
    const c = await ensureCareersSiteCompany(t.db, { url: "acme.example/careers" });
    expect(c).toMatchObject({ token: "https://acme.example/careers", name: "Acme Example", domain: "acme.example" });
  });

  it("refuses to create a row when another row owns the domain", async () => {
    await t.db.insert(companies).values({ atsType: "greenhouse", atsToken: "acme", name: "Acme", domain: "acme.com" });
    expect(await ensureCareersSiteCompany(t.db, { url: "https://www.acme.com/careers" })).toBeNull();
    expect(await t.db.select().from(companies)).toHaveLength(1); // only the greenhouse row
  });

  it("refuses when a careers-site row with the same host is there under another path", async () => {
    const first = await ensureCareersSiteCompany(t.db, { url: "https://acme.example/jobs", name: "Acme" });
    expect(first).not.toBeNull();
    expect(await ensureCareersSiteCompany(t.db, { url: "https://acme.example/careers", name: "Acme again" })).toBeNull();
    expect(await t.db.select().from(companies)).toHaveLength(1);
  });

  it("returns null for a URL that cannot be a token", async () => {
    expect(await ensureCareersSiteCompany(t.db, { url: "not a url" })).toBeNull();
    expect(await t.db.select().from(companies)).toHaveLength(0);
  });
});
