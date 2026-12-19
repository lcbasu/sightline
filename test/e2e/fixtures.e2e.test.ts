// End-to-end: real headless Chromium renders the fixture pages; model calls
// are replayed from test/recordings so this runs in CI with no API key.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capture } from "../../src/core/capture";
import { ReplayClient } from "../../src/core/llm";
import { auditCapture } from "../../src/core/pipeline";
import type { AuditResult, PageCapture } from "../../src/core/types";
import { verifyAll } from "../../src/core/verify";
import { FIXTURES, fuzzVerifier, loadGroundTruth, runFixtures, score, summarise } from "../../src/node/evaluate";
import { launchPlaywright } from "../../src/node/playwright";
import { serveDir } from "../../src/node/static";

const gt = loadGroundTruth();
let results: Record<string, AuditResult>;
let captures: Record<string, PageCapture>;

beforeAll(async () => {
  const client = new ReplayClient(JSON.parse(readFileSync("test/recordings/fixtures.json", "utf8")));
  ({ results, captures } = await runFixtures(client));
}, 120_000);

describe("fixture audits (replayed model, real browser)", () => {
  it("collects elements and screenshots for every fixture", () => {
    for (const f of FIXTURES) {
      expect(captures[f].elements.length).toBeGreaterThan(10);
      expect(captures[f].marked.startsWith("data:image/jpeg")).toBe(true);
    }
  });

  it("finds the intended failures with high precision and recall", () => {
    const sum = summarise(FIXTURES.map((f) => score(f, results[f], gt)), gt);
    console.log(`precision=${sum.precision} recall=${sum.recall} tp=${sum.tp} fp=${sum.fp}`);
    expect(sum.precision).toBeGreaterThanOrEqual(0.95);
    expect(sum.recall).toBeGreaterThanOrEqual(0.95);
  });

  it("reports nothing on the clean control page and rejects every claim there", () => {
    expect(results.clean.findings).toEqual([]);
    expect(results.clean.rejected.length).toBeGreaterThan(0);
  });

  it("measures text over an image from real pixels", () => {
    const hero = results.cafe.findings.find((f) => f.type === "low_contrast" && f.sources.includes("pixels"));
    expect(hero).toBeDefined();
    expect(Number(hero!.measured!.split(":")[0])).toBeLessThan(3);
  });

  it("the vision model adds failures that DOM and pixel checks alone miss", async () => {
    const noModel = await Promise.all(FIXTURES.map((f) => auditCapture(captures[f], null, { key: f })));
    const base = summarise(FIXTURES.map((f, i) => score(f, noModel[i], gt)), gt);
    const withModel = summarise(FIXTURES.map((f) => score(f, results[f], gt)), gt);
    expect(base.precision).toBe(1);
    expect(base.recall).toBeLessThan(0.7);
    expect(withModel.recall - base.recall).toBeGreaterThan(0.3);
  });

  it("the verifier accepts under 1% of random claims that are not real failures", () => {
    let sent = 0, falseAccepts = 0;
    for (const f of FIXTURES) {
      for (const v of Object.values(fuzzVerifier(f, captures[f], gt, 1000))) {
        sent += v.sent;
        falseAccepts += v.falseAccepts;
      }
    }
    expect(falseAccepts / sent).toBeLessThan(0.01);
  });

  it("every finding carries a patch", () => {
    for (const f of FIXTURES) for (const x of results[f].findings) expect(x.patch?.after).toBeTruthy();
  });
});

describe("Sightline audits itself", () => {
  let srv: Awaited<ReturnType<typeof serveDir>>;
  beforeAll(async () => {
    srv = await serveDir("public");
  });
  afterAll(async () => srv?.close());

  it.each(["/", "/?example=cafe"])("%s has no measured failures", async (path) => {
    const b = await launchPlaywright();
    try {
      const cap = await capture(b, `${srv.url}${path}`);
      const v = verifyAll(cap, null);
      expect(v.findings.map((f) => `${f.type} ${f.selector} ${f.measured ?? ""}`)).toEqual([]);
    } finally {
      await b.close();
    }
  }, 60_000);
});
