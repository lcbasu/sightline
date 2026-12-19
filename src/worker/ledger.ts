// One Durable Object holds the demo's daily budget, per-visitor limits and
// browser-time cap. A single instance gives atomic, consistent counters.

import { DurableObject } from "cloudflare:workers";
import { decide, type Limits, type LedgerDay } from "./limits";

export class Ledger extends DurableObject {
  private async day(today: string): Promise<LedgerDay> {
    return (await this.ctx.storage.get<LedgerDay>(`day:${today}`)) ?? { spendUsd: 0, browserSec: 0, audits: 0, visitors: {} };
  }

  /** Reserve budget for one audit. Returns whether vision may run and whether the audit may run at all. */
  async reserve(visitor: string, limits: Limits, estimate: { usd: number; browserSec: number }) {
    const today = new Date().toISOString().slice(0, 10);
    const d = await this.day(today);
    const verdict = decide(d, visitor, limits, estimate);
    if (verdict.allowed) {
      d.audits++;
      d.visitors[visitor] = (d.visitors[visitor] ?? 0) + 1;
      d.browserSec += estimate.browserSec;
      if (verdict.vision) d.spendUsd += estimate.usd;
      await this.ctx.storage.put(`day:${today}`, d);
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    }
    return { ...verdict, today };
  }

  /** Replace an estimate with what the audit actually used. */
  async commit(today: string, estimate: { usd: number; browserSec: number }, actual: { usd: number; browserSec: number }) {
    const d = await this.day(today);
    d.spendUsd = Math.max(0, d.spendUsd + actual.usd - estimate.usd);
    d.browserSec = Math.max(0, d.browserSec + actual.browserSec - estimate.browserSec);
    await this.ctx.storage.put(`day:${today}`, d);
  }

  async status(limits: Limits) {
    const today = new Date().toISOString().slice(0, 10);
    const d = await this.day(today);
    return { today, spendUsd: d.spendUsd, budgetUsd: limits.dailyBudgetUsd, browserSec: d.browserSec, browserCapSec: limits.dailyBrowserSec, audits: d.audits };
  }

  /** Drop old days; only today and yesterday are kept. */
  async alarm() {
    const keep = new Set([0, 1].map((n) => `day:${new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)}`));
    const all = await this.ctx.storage.list({ prefix: "day:" });
    for (const k of all.keys()) if (!keep.has(k)) await this.ctx.storage.delete(k);
    await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }
}
