// Sightline API on Cloudflare Workers. Static UI, example audits and the
// fixture pages are served from ./public by Workers static assets.

import { auditCapture } from "../core/pipeline";
import { capture } from "../core/capture";
import { MODELS, TokenFactoryClient } from "../core/llm";
import type { AuditResult } from "../core/types";
import { issueMarkdown } from "../core/report";
import { checkUrl, sha256 } from "./guard";
import { limitsFrom } from "./limits";
import { launchCloudflare } from "./renderer";
export { Ledger } from "./ledger";

export interface Env {
  ASSETS: Fetcher;
  BROWSER: Fetcher;
  CACHE: KVNamespace;
  LEDGER: DurableObjectNamespace<import("./ledger").Ledger>;
  /** Nebius Token Factory key. Set with `wrangler secret put NEBIUS_API_KEY`. */
  NEBIUS_API_KEY?: string;
  DAILY_BUDGET_USD?: string;
  PER_VISITOR_DAILY?: string;
  DAILY_BROWSER_SEC?: string;
}

const CACHE_TTL = 7 * 86_400;
const ESTIMATE = { usd: 0.01, browserSec: 12 };

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });

const err = (status: number, code: string, message: string) => json({ error: code, message }, status);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const ledger = () => env.LEDGER.get(env.LEDGER.idFromName("global"));
    try {
      if (url.pathname === "/api/status" && req.method === "GET") {
        const s = await ledger().status(limitsFrom(env));
        return json({ live: Boolean(env.NEBIUS_API_KEY), models: MODELS, ...s });
      }
      if (url.pathname === "/api/audit" && req.method === "POST") return await runAudit(req, env, ctx, ledger());
      const m = url.pathname.match(/^\/api\/audit\/([a-f0-9]{16,64})(\.md)?$/);
      if (m && req.method === "GET") {
        const r = await env.CACHE.get<AuditResult>(`audit:${m[1]}`, "json");
        if (!r) return err(404, "not_found", "That audit has expired or never existed.");
        if (m[2]) return new Response(issueMarkdown(r, `${url.origin}/?audit=${m[1]}`), { headers: { "content-type": "text/markdown; charset=utf-8" } });
        return json(r, 200, { "cache-control": "public, max-age=300" });
      }
      if (url.pathname.startsWith("/api/")) return err(404, "not_found", "Unknown endpoint.");
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e);
      return err(500, "internal", "Something went wrong on our side. Please try again.");
    }
  },
} satisfies ExportedHandler<Env>;

async function runAudit(req: Request, env: Env, ctx: ExecutionContext, ledger: DurableObjectStub<import("./ledger").Ledger>) {
  const body = (await req.json().catch(() => ({}))) as { url?: string; fresh?: boolean };
  const checked = checkUrl(String(body.url ?? ""));
  if (!checked.ok) return err(400, "bad_url", checked.error);
  const target = checked.url;
  // Vision audits and measured-only audits are cached under different ids, so
  // setting the key never serves a stale measured-only result.
  const id = (await sha256(target)).slice(0, 24);
  const measuredId = (await sha256(`${target}|measured`)).slice(0, 24);

  if (!body.fresh) {
    const hit = await env.CACHE.get<AuditResult>(`audit:${id}`, "json");
    if (hit) return json({ id, cached: true, result: hit });
    if (!env.NEBIUS_API_KEY) {
      const m = await env.CACHE.get<AuditResult>(`audit:${measuredId}`, "json");
      if (m) return json({ id: measuredId, cached: true, result: m });
    }
  }

  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const visitor = (await sha256(`${ip}|${new Date().toISOString().slice(0, 10)}`)).slice(0, 16);
  const limits = limitsFrom(env);
  const verdict = await ledger.reserve(visitor, limits, ESTIMATE);
  if (!verdict.allowed) {
    return verdict.reason === "visitor_limit"
      ? err(429, "visitor_limit", `The public demo allows ${limits.perVisitorDaily} new audits per visitor per day. The example audits stay open.`)
      : err(429, "browser_limit", "Today's headless-browser time for the demo is used up. The example audits stay open; try again after 00:00 UTC.");
  }
  const useVision = verdict.vision && Boolean(env.NEBIUS_API_KEY);
  const visionOff: AuditResult["visionOff"] = !env.NEBIUS_API_KEY ? "no_key" : verdict.vision ? undefined : "budget";

  let result: AuditResult;
  const t0 = Date.now();
  let browserSec = 0;
  try {
    const browser = await launchCloudflare(env.BROWSER);
    let cap;
    try {
      cap = await capture(browser, target);
    } finally {
      await browser.close().catch(() => {});
      browserSec = (Date.now() - t0) / 1000;
    }
    // REAL KEY NEEDED HERE: NEBIUS_API_KEY from Worker secrets.
    const client = useVision ? new TokenFactoryClient(env.NEBIUS_API_KEY!) : null;
    result = await auditCapture(cap, client, { mode: "live", visionOff });
  } catch (e) {
    ctx.waitUntil(ledger.commit(verdict.today, ESTIMATE, { usd: 0, browserSec }));
    const msg = String((e as Error)?.message ?? e);
    if (/429|Rate limit|too many/i.test(msg)) return err(503, "browser_busy", "All demo browsers are busy. Please try again in about 20 seconds.");
    if (/timeout|net::|ERR_/i.test(msg)) return err(502, "page_failed", "The page did not load within 20 seconds, or it blocked our headless browser.");
    throw e;
  }
  ctx.waitUntil(ledger.commit(verdict.today, ESTIMATE, { usd: result.totals.costUsd, browserSec }));
  const key = result.modelSource === "none" ? measuredId : id;
  ctx.waitUntil(env.CACHE.put(`audit:${key}`, JSON.stringify(result), { expirationTtl: result.modelSource === "none" ? 3600 : CACHE_TTL }));
  return json({ id: key, cached: false, result });
}
