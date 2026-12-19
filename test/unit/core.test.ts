import { describe, expect, it, vi } from "vitest";
import { contrast, over, parseColor, requiredRatio } from "../../src/core/color";
import { costUsd, extractJson, ReplayClient, TokenFactoryClient, TokenFactoryError } from "../../src/core/llm";
import { openTag, passingColor, templatePatch, writePatches } from "../../src/core/patch";
import { issueMarkdown } from "../../src/core/report";
import type { ElementFact, PageCapture, VisionClaim } from "../../src/core/types";
import { geometricOrder, lisIndexes, measure, outOfOrder, verifyAll, verifyClaim } from "../../src/core/verify";
import { elementTable, parseVision, VISION_SCHEMA } from "../../src/core/vision";

const el = (p: Partial<ElementFact> & { id: number }): ElementFact => ({
  kind: "text", tag: "p", role: "", name: "", text: "", rect: { x: 0, y: p.id * 40, w: 100, h: 30 },
  html: "<p>", selector: `#e${p.id}`, tabIndexOrder: -1, ...p,
});
const cap = (elements: ElementFact[], pixel: PageCapture["pixel"] = []): PageCapture => ({
  url: "https://x.test/", title: "t", viewport: { width: 1280, height: 800 }, pageHeight: 1000,
  elements, screenshot: "data:", marked: "data:", pixel, renderMs: 1,
});
const claim = (c: Partial<VisionClaim> & Pick<VisionClaim, "type" | "element">): VisionClaim => ({ evidence: "e", confidence: 0.9, ...c });

describe("colour", () => {
  it("matches WCAG reference ratios", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([255, 255, 255], [255, 255, 255])).toBe(1);
    expect(contrast([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2); // #767676 is the classic 4.5 pass
  });
  it("parses rgb and rgba and composites alpha", () => {
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
    expect(parseColor("rgba(1,2,3,0.5)")).toEqual([1, 2, 3, 0.5]);
    expect(parseColor("transparent")).toBeNull();
    expect(over([0, 0, 0, 0.5], [255, 255, 255, 1])[0]).toBeCloseTo(127.5);
  });
  it("uses the large-text threshold", () => {
    expect(requiredRatio(16, 400)).toBe(4.5);
    expect(requiredRatio(24, 400)).toBe(3);
    expect(requiredRatio(19, 700)).toBe(3);
  });
});

describe("order", () => {
  it("finds the longest increasing subsequence", () => {
    expect([...lisIndexes([1, 2, 0, 3, 4])].sort()).toEqual([0, 1, 3, 4]);
    expect(lisIndexes([]).size).toBe(0);
  });
  it("groups rows and flags the element out of order", () => {
    const a = el({ id: 1, kind: "link", rect: { x: 0, y: 0, w: 50, h: 20 }, tabIndexOrder: 2 });
    const b = el({ id: 2, kind: "link", rect: { x: 100, y: 2, w: 50, h: 20 }, tabIndexOrder: 0 });
    const c = el({ id: 3, kind: "link", rect: { x: 200, y: 0, w: 50, h: 20 }, tabIndexOrder: 1 });
    expect(geometricOrder([c, b, a])).toEqual([1, 2, 3]);
    expect([...outOfOrder([a, b, c], [1, 2, 3])]).toEqual([1]);
  });
});

describe("verifier", () => {
  const button = el({ id: 1, kind: "control", tag: "button", tabIndexOrder: 0, html: '<button class="x"><svg></svg></button>' });
  const named = el({ id: 2, kind: "control", tag: "button", name: "Search", tabIndexOrder: 1 });
  const grey = el({ id: 3, text: "fine print", fg: "rgb(170, 170, 170)", bg: "rgba(255,255,255,1)", bgKind: "solid", fontSizePx: 13 });
  const black = el({ id: 4, text: "body", fg: "rgb(20, 20, 20)", bg: "rgba(255,255,255,1)", bgKind: "solid" });
  const img = el({ id: 5, kind: "image", tag: "img", name: "banner", alt: "banner", rect: { x: 0, y: 500, w: 400, h: 100 } });
  const dot = el({ id: 6, kind: "swatch", tag: "span", bg: "rgb(22, 163, 74)", rect: { x: 0, y: 700, w: 12, h: 12 } });
  const more = el({ id: 7, kind: "link", tag: "a", name: "Read more", href: "/a", tabIndexOrder: 2 });
  const hero = el({ id: 8, text: "Big title", fg: "rgb(255,255,255)", bgKind: "image", fontSizePx: 48, fontWeight: 700 });
  const c = cap([button, named, grey, black, img, dot, more, hero], [{ id: 8, p10: 1.4, median: 2, samples: 500 }]);
  const ms = measure(c);

  it("accepts an unnamed control and rejects a named one", () => {
    expect(verifyClaim(claim({ type: "unnamed_control", element: 1, suggested_label: "Search" }), c, ms).ok).toBe(true);
    const r = verifyClaim(claim({ type: "unnamed_control", element: 2 }), c, ms);
    expect(r.ok).toBe(false);
  });
  it("rejects claims about elements that do not exist", () => {
    const r = verifyClaim(claim({ type: "low_contrast", element: 99 }), c, ms);
    expect(r).toEqual({ ok: false, reason: "There is no element #99 on the page." });
  });
  it("checks contrast claims against measurements, not the model", () => {
    expect(verifyClaim(claim({ type: "low_contrast", element: 3 }), c, ms).ok).toBe(true);
    expect(verifyClaim(claim({ type: "low_contrast", element: 4 }), c, ms).ok).toBe(false);
    const px = verifyClaim(claim({ type: "low_contrast", element: 8 }), c, ms);
    expect(px.ok && px.finding.sources).toContain("pixels");
  });
  it("image of text needs words the alt text lacks and enough confidence", () => {
    expect(verifyClaim(claim({ type: "image_of_text", element: 5, visible_text: "Winter sale 30% off" }), c, ms).ok).toBe(true);
    expect(verifyClaim(claim({ type: "image_of_text", element: 5, visible_text: "banner banner" }), c, ms).ok).toBe(false);
    expect(verifyClaim(claim({ type: "image_of_text", element: 5, visible_text: "Winter sale 30% off", confidence: 0.3 }), c, ms).ok).toBe(false);
  });
  it("colour-only: swatches pass, links and labelled buttons do not", () => {
    expect(verifyClaim(claim({ type: "color_only", element: 6 }), c, ms).ok).toBe(true);
    expect(verifyClaim(claim({ type: "color_only", element: 7 }), c, ms).ok).toBe(false);
    expect(verifyClaim(claim({ type: "color_only", element: 2 }), c, ms).ok).toBe(false);
  });
  it("produces measured findings with no model at all", () => {
    const v = verifyAll(c, null);
    const types = v.findings.map((f) => `${f.type}-${f.element}`).sort();
    expect(types).toEqual(["ambiguous_link-7", "low_contrast-3", "low_contrast-8", "unnamed_control-1"]);
    expect(v.rejected).toEqual([]);
  });
  it("merges a confirming vision claim into the measured finding", () => {
    const v = verifyAll(c, { claims: [claim({ type: "unnamed_control", element: 1, suggested_label: "Search" })], visual_order: [] });
    const f = v.findings.find((x) => x.id === "unnamed_control-1")!;
    expect(f.sources).toEqual(expect.arrayContaining(["dom", "vision"]));
    expect(f.suggestion).toBe("Search");
  });
});

describe("vision parsing", () => {
  it("strips think blocks and fences, drops malformed claims", () => {
    const r = parseVision('<think>hmm</think>```json\n{"claims":[{"type":"low_contrast","element":3,"evidence":"x","confidence":2},{"type":"made_up","element":1},{"type":"unnamed_control","element":"x"}],"visual_order":[1,"2",null]}\n```');
    expect(r.claims).toHaveLength(1);
    expect(r.claims[0].confidence).toBe(1);
    expect(r.visual_order).toEqual([1, 2]);
  });
  it("returns nothing for garbage", () => {
    expect(parseVision("sorry, I cannot")).toEqual({ claims: [], visual_order: [] });
  });
  it("never sends ground-truth labels or selectors to the model", () => {
    const t = elementTable([el({ id: 1, gt: "secret-label", selector: "#secret", name: "Go", kind: "control", tabIndexOrder: 0 })]);
    expect(t).not.toContain("secret");
    expect(t).toContain("#1 control");
    expect(t).toContain("tab=0");
  });
  it("schema forbids reading_order as a claim type", () => {
    const types = (VISION_SCHEMA.properties.claims.items.properties.type as { enum: string[] }).enum;
    expect(types).not.toContain("reading_order");
  });
});

describe("Token Factory client", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const body = { choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 400 } } };

  it("posts to the OpenAI-compatible endpoint with the bearer key", async () => {
    const f = vi.fn(async () => ok(body));
    const c = new TokenFactoryClient("k-test", { fetch: f as never });
    const r = await c.chat({ model: "m", messages: [] });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.tokenfactory.nebius.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k-test");
    expect(r.usage).toEqual({ prompt_tokens: 1000, completion_tokens: 100, cached_tokens: 400 });
  });
  it("retries 529 overload and then succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response("busy", { status: 529 })).mockResolvedValueOnce(ok(body));
    const c = new TokenFactoryClient("k", { fetch: f as never });
    await c.chat({ model: "m", messages: [] });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not retry a 401", async () => {
    const f = vi.fn(async () => new Response("bad key", { status: 401 }));
    const c = new TokenFactoryClient("k", { fetch: f as never });
    await expect(c.chat({ model: "m", messages: [] })).rejects.toBeInstanceOf(TokenFactoryError);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("refuses to start without a key", () => {
    expect(() => new TokenFactoryClient("")).toThrow(/NEBIUS_API_KEY/);
  });
  it("prices cached tokens at the cached rate", () => {
    // 600 uncached * 0.30 + 400 cached * 0.06 + 100 out * 0.90, per million
    expect(costUsd("nvidia/Nemotron-3.5-Super-VL", { prompt_tokens: 1000, cached_tokens: 400, completion_tokens: 100 })).toBeCloseTo(0.000294, 9);
  });
  it("replay resolves @gt and @name references", async () => {
    const r = new ReplayClient({ k: { content: { a: "@gt:x", b: "@name:Go", c: "id-{gt:x}" }, usage: { prompt_tokens: 1, completion_tokens: 1, cached_tokens: 0 } } });
    const out = await r.chat({ model: "m", messages: [] }, { key: "k", resolve: (k, v) => (k === "gt" && v === "x" ? 7 : 9) });
    expect(JSON.parse(out.content)).toEqual({ a: 7, b: 9, c: "id-7" });
  });
  it("extractJson finds the object in chatty output", () => {
    expect(extractJson('Sure! {"x": 1} hope it helps')).toBe('{"x": 1}');
  });
});

describe("patches", () => {
  it("computes the closest passing colour", () => {
    const c = passingColor([170, 170, 170, 1], [255, 255, 255, 1], 4.5)!;
    expect(contrast(c, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
    expect(c[0]).toBeGreaterThan(90); // still a grey, not black
  });
  it("templates an aria-label from the model's suggestion", () => {
    const e = el({ id: 1, kind: "control", tag: "button", html: '<button class="x"><svg></svg></button>' });
    const p = templatePatch({ type: "unnamed_control", suggestion: "Search", selector: "#b" } as never, e);
    expect(p.after).toContain('aria-label="Search"');
    expect(openTag(e.html)).toBe('<button class="x">');
  });
  it("rejects unsafe or empty model patches and keeps the template", async () => {
    const e = el({ id: 1, kind: "control", tag: "button", html: '<button class="x"></button>' });
    const v = verifyAll(cap([e]), null);
    const client = new ReplayClient({ p: { content: { patches: [{ id: "unnamed_control-1", after: '<button onclick="evil()">' }] }, usage: { prompt_tokens: 1, completion_tokens: 1, cached_tokens: 0 } } });
    const r = await writePatches(v.findings, [e], client, "p");
    expect(r.modelPatches).toBe(0);
    expect(v.findings[0].patch?.by).toBe("template");
  });
});

describe("report", () => {
  it("renders a GitHub issue with diff blocks", () => {
    const e = el({ id: 1, kind: "control", tag: "button", html: '<button class="x"></button>' });
    const v = verifyAll(cap([e]), null);
    v.findings[0].patch = templatePatch(v.findings[0], e);
    const md = issueMarkdown({ version: 1, url: "https://x.test/", title: "X", createdAt: "2026-12-19T00:00:00Z", mode: "live", modelSource: "none", screenshot: "", viewport: { width: 1, height: 1 }, pageHeight: 1, findings: v.findings, rejected: [], usage: [], totals: { costUsd: 0, promptTokens: 0, completionTokens: 0, ms: 0 }, stats: { elements: 1, claims: 0, verifiedClaims: 0, measuredOnly: 1 } });
    expect(md).toContain("WCAG 4.1.2");
    expect(md).toContain("```diff");
  });
});
