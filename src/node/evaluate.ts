// Runs the audit pipeline on the fixture pages and scores it against ground truth.
import { readFileSync } from "node:fs";
import { auditCapture } from "../core/pipeline";
import { capture } from "../core/capture";
import { verifyClaim, measure } from "../core/verify";
import { CLAIM_TYPES, type PageCapture, type VisionClaim } from "../core/types";
import type { ChatClient } from "../core/llm";
import type { AuditResult } from "../core/types";
import { launchPlaywright } from "./playwright";
import { serveDir } from "./static";

export const FIXTURES = ["cafe", "signup", "dashboard", "clean"] as const;
type GT = Record<string, Record<string, string[]>>;

export interface Score {
  fixture: string;
  findings: number;
  tp: number;
  fp: { type: string; element: number; gt?: string; selector: string; fromVision: boolean }[];
  missed: string[];
  rejected: number;
}

export function score(fixture: string, r: AuditResult, gt: GT): Score {
  const truth = gt[fixture] ?? {};
  const hit = new Set<string>();
  const fp: Score["fp"] = [];
  let tp = 0;
  for (const f of r.findings) {
    if (f.gt && truth[f.gt]?.includes(f.type)) {
      tp++;
      hit.add(f.gt);
    } else fp.push({ type: f.type, element: f.element, gt: f.gt, selector: f.selector, fromVision: f.sources.includes("vision") });
  }
  return {
    fixture,
    findings: r.findings.length,
    tp,
    fp,
    missed: Object.keys(truth).filter((k) => !hit.has(k)),
    rejected: r.rejected.length,
  };
}

export function summarise(scores: Score[], gt: GT) {
  const tp = scores.reduce((s, x) => s + x.tp, 0);
  const fp = scores.reduce((s, x) => s + x.fp.length, 0);
  const total = FIXTURES.reduce((s, f) => s + Object.keys(gt[f] ?? {}).length, 0);
  const found = total - scores.reduce((s, x) => s + x.missed.length, 0);
  return { tp, fp, precision: tp + fp ? tp / (tp + fp) : 1, recall: total ? found / total : 1, groundTruth: total };
}

export function loadGroundTruth(path = "test/ground-truth.json"): GT {
  const j = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const out: GT = {};
  for (const [k, v] of Object.entries(j)) if (!k.startsWith("_")) out[k] = v as Record<string, string[]>;
  return out;
}

export async function runFixtures(client: ChatClient | null, opts: { root?: string; baseUrl?: string } = {}) {
  const srv = opts.baseUrl ? null : await serveDir(opts.root ?? "public");
  const base = opts.baseUrl ?? srv!.url;
  const results: Record<string, AuditResult> = {};
  const captures: Record<string, PageCapture> = {};
  const browser = await launchPlaywright();
  try {
    for (const f of FIXTURES) captures[f] = await capture(browser, `${base}/fixtures/${f}.html`);
  } finally {
    await browser.close();
    await srv?.close();
  }
  for (const f of FIXTURES) results[f] = await auditCapture(captures[f], client, { key: f, mode: "example" });
  return { results, captures };
}

/** Deterministic PRNG so fuzz runs are reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Adversarial check of the verifier alone: fire random claims (random type,
 * element, text, confidence) at a captured page and count how many it accepts
 * that are NOT real failures. This measures the grounding layer without
 * trusting any model output.
 */
export function fuzzVerifier(fixture: string, cap: PageCapture, gt: GT, n = 2000, seed = 7) {
  const rand = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
  const ms = measure(cap);
  const truth = gt[fixture] ?? {};
  const pageWords = cap.elements.flatMap((e) => `${e.text} ${e.name}`.split(/\s+/)).filter((w) => w.length > 2);
  const types = CLAIM_TYPES.filter((t) => t !== "reading_order");
  const byType: Record<string, { sent: number; accepted: number; falseAccepts: number }> = {};
  for (let i = 0; i < n; i++) {
    const type = pick(types);
    const el = rand() < 0.1 ? 900 + Math.floor(rand() * 50) : pick(cap.elements).id;
    const words = Array.from({ length: 2 + Math.floor(rand() * 6) }, () => pick(pageWords)).join(" ");
    const claim: VisionClaim = {
      type,
      element: el,
      evidence: "fuzz",
      suggested_label: words,
      visible_text: rand() < 0.5 ? words : "Lorem ipsum dolor sit amet",
      description: words,
      confidence: rand(),
    };
    const r = verifyClaim(claim, cap, ms);
    const b = (byType[type] ??= { sent: 0, accepted: 0, falseAccepts: 0 });
    b.sent++;
    if (r.ok) {
      b.accepted++;
      const e = cap.elements.find((x) => x.id === el);
      if (!(e?.gt && truth[e.gt]?.includes(type))) b.falseAccepts++;
    }
  }
  return byType;
}
