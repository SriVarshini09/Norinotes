import { describe, expect, it } from "vitest";
import type { CareerPoint, FitMapEntry } from "@norinote/shared";
import { fitLoop, renderEvidencePoints } from "./fitloop.js";
import type { ResumeContent } from "./types.js";

/**
 * The fit-tuned render loop, against a fake scorer standing in for scoreFit. What the test pins: the loop measures the
 * plain selection first, only adds verbatim career-point lines when the page hides supported requirements, only keeps
 * the emphasis when the second measurement actually improved, and never writes a word of its own.
 */

const NOW = new Date("2026-12-03T12:00:00Z");

const role = (id: string, title: string, org: string, start: string, end: string | null, text: string, skills: string[]): CareerPoint =>
  ({ id, kind: "role", title, org, startDate: start, endDate: end, text, skills, scope: {}, metrics: {}, sourceQuote: null });

const A = role("a", "Platform Engineer", "Fjord Data", "2024-01", null,
  "Owns the deployment platform and the golden paths.\nCut the deploy time by 70 percent.\nRuns the on-call rotation.",
  ["typescript"]);
const B = role("b", "DevOps Engineer", "Marlinspike Hosting", "2019-08", "2022-05",
  [
    // Five heavy lines (each with a number) fill the recent-role cap of 5; the Kubernetes line ranks last and hides.
    "Shipped 40 GitHub Actions pipelines through 2020.",
    "Shipped 46 GitHub Actions pipelines through 2021.",
    "Shipped 52 GitHub Actions pipelines through 2022.",
    "Automated 12 deploy gates in GitHub Actions.",
    "Retired 7 hand-run scripts for GitHub Actions jobs.",
    "Migrated the fleet to Kubernetes.",
  ].join("\n"),
  ["terraform"]);

const FIT_MAP: FitMapEntry[] = [
  { requirement: "GitHub Actions pipelines", mustHave: true, score: 0.9, careerPointIds: ["b"] },
  { requirement: "Kubernetes operations", mustHave: true, score: 0.4, careerPointIds: ["b"] },
];

const points = [A, B];
const input = {
  points,
  spec: null,
  fitMap: FIT_MAP,
  contact: { name: "Ada Example", email: "ada@example.com" },
  jobTitle: "Platform Engineer",
  now: NOW,
  target: 0.6,
};

/** 0.8 when the render shows the Kubernetes line, 0.4 otherwise. */
const scorerFor = (mark: number, miss: number) =>
  (render: ResumeContent) => {
    const shown = render.experience.flatMap((r) => r.bullets).map((b) => b.text);
    return Promise.resolve({ fit: 0.4, calibrated: shown.some((t) => /Kubernetes/i.test(t)) ? mark : miss });
  };

describe("fitLoop", () => {
  it("measures the plain selection, adds the hidden supported line, and stops at the threshold", async () => {
    const r = await fitLoop({ ...input, scorer: scorerFor(0.8, 0.4) });
    expect(r.rounds.map((x) => x.action)).toEqual(["selection", "emphasis"]);
    expect(r.rounds[0]!.calibrated).toBe(0.4);
    expect(r.rounds[1]!.calibrated).toBe(0.8);
    expect(r.stopReason).toBe("threshold");
    expect(r.added).toContain("Kubernetes operations");
    expect(r.inserted).toHaveLength(1);
    expect(r.inserted[0]!.containerId).toBe("b");
    // Verbatim: the added bullet is a line of the career point, nothing written by the loop.
    expect(r.inserted[0]!.text).toBe("Migrated the fleet to Kubernetes.");
    expect(r.content.experience.find((e) => e.careerPointId === "b")!.bullets.some((b) => b.text === "Migrated the fleet to Kubernetes.")).toBe(true);
    expect(r.base.experience.find((e) => e.careerPointId === "b")!.bullets.some((b) => b.text === "Migrated the fleet to Kubernetes.")).toBe(false);
  });

  it("keeps the plain selection when the emphasis did not help", async () => {
    const r = await fitLoop({ ...input, scorer: scorerFor(0.4, 0.4) });
    expect(r.rounds).toHaveLength(2);
    expect(r.stopReason).toBe("no-lever");
    expect(r.content).toEqual(r.base);
    expect(r.inserted).toHaveLength(0);
  });

  it("stops with no lever when every supported requirement is already shown", async () => {
    const generous = await fitLoop({ ...input, fitMap: [FIT_MAP[0]!], scorer: scorerFor(0.4, 0.4) });
    expect(generous.stopReason).toBe("no-lever");
  });

  it("measures once and stops inside the budget", async () => {
    const r = await fitLoop({ ...input, scorer: scorerFor(0.8, 0.4), maxRounds: 1 });
    expect(r.rounds).toHaveLength(1);
    expect(r.stopReason).toBe("budget");
  });

  it("runs the plain selection when there is no scorer", async () => {
    const r = await fitLoop({ ...input, scorer: null });
    expect(r.stopReason).toBe("no-scorer");
    expect(r.rounds).toHaveLength(0);
  });
});

describe("renderEvidencePoints", () => {
  it("reduces each shown container to exactly what the resume prints for it", async () => {
    const r = await fitLoop({ ...input, scorer: scorerFor(0.8, 0.4) });
    const pts = renderEvidencePoints(r.content, points);
    const b = pts.find((p) => p.id === "b");
    expect(b).toBeTruthy();
    expect(b!.kind).toBe("role");
    expect(b!.text).toContain("Migrated the fleet to Kubernetes.");
    expect(b!.skills).toEqual(["terraform"]);
    // A hidden container contributes no evidence.
    expect(pts.filter((p) => p.id === "a").length).toBe(1);
  });
});
