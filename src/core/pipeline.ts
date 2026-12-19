import { capture, type BrowserLike } from "./capture";
import { costUsd, MODELS, type ChatClient } from "./llm";
import { writePatches } from "./patch";
import type { AuditResult, PageCapture, Usage, VisionResult } from "./types";
import { verifyAll } from "./verify";
import { askVision, resolver } from "./vision";

export interface AuditOptions {
  /** Recording key prefix, e.g. "cafe" → "cafe/vision", "cafe/patch". */
  key?: string;
  mode?: AuditResult["mode"];
  thinking?: boolean;
  /** Skip the patch model (templates only). */
  noPatchModel?: boolean;
  visionOff?: AuditResult["visionOff"];
}

/** Full audit of an already captured page. */
export async function auditCapture(cap: PageCapture, client: ChatClient | null, opts: AuditOptions = {}): Promise<AuditResult> {
  const t0 = Date.now();
  const usage: Usage[] = [];
  let vision: VisionResult | null = null;
  let visionOff = client ? undefined : opts.visionOff;
  if (client) {
    let v: Awaited<ReturnType<typeof askVision>>;
    try {
      v = await askVision(client, cap, { key: `${opts.key ?? "page"}/vision`, thinking: opts.thinking });
    } catch (e) {
      // Degrade to measured checks rather than fail the audit.
      console.error("vision call failed", e);
      return auditCapture(cap, null, { ...opts, visionOff: "error" });
    }
    vision = v.result;
    usage.push({
      model: MODELS.vision,
      role: "vision",
      promptTokens: v.raw.usage.prompt_tokens,
      cachedTokens: v.raw.usage.cached_tokens,
      completionTokens: v.raw.usage.completion_tokens,
      costUsd: costUsd(MODELS.vision, v.raw.usage),
      ms: v.raw.ms,
    });
  }
  const ver = verifyAll(cap, vision);
  const p = await writePatches(ver.findings, cap.elements, opts.noPatchModel ? null : client, `${opts.key ?? "page"}/patch`, resolver(cap));
  if (p.raw) {
    usage.push({
      model: MODELS.patch,
      role: "patch",
      promptTokens: p.raw.usage.prompt_tokens,
      cachedTokens: p.raw.usage.cached_tokens,
      completionTokens: p.raw.usage.completion_tokens,
      costUsd: costUsd(MODELS.patch, p.raw.usage),
      ms: p.raw.ms,
    });
  }
  return {
    version: 1,
    url: cap.url,
    title: cap.title,
    createdAt: new Date().toISOString(),
    mode: opts.mode ?? "live",
    modelSource: client?.source ?? "none",
    visionOff,
    screenshot: cap.screenshot,
    viewport: cap.viewport,
    pageHeight: cap.pageHeight,
    findings: ver.findings,
    rejected: ver.rejected,
    usage,
    totals: {
      costUsd: usage.reduce((s, u) => s + u.costUsd, 0),
      promptTokens: usage.reduce((s, u) => s + u.promptTokens, 0),
      completionTokens: usage.reduce((s, u) => s + u.completionTokens, 0),
      ms: cap.renderMs + (Date.now() - t0),
    },
    stats: {
      elements: cap.elements.length,
      claims: vision?.claims.length ?? 0,
      verifiedClaims: ver.verifiedClaims,
      measuredOnly: ver.measuredOnly,
    },
  };
}

/** Render a URL with the given browser and audit it. The browser is closed before any model call. */
export async function audit(browser: BrowserLike, url: string, client: ChatClient | null, opts: AuditOptions = {}): Promise<AuditResult> {
  let cap: PageCapture;
  try {
    cap = await capture(browser, url);
  } finally {
    await browser.close().catch(() => {});
  }
  return auditCapture(cap, client, opts);
}
