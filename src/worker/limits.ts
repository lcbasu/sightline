// Pure budget and rate-limit policy (unit-tested without a Durable Object).

export interface Limits {
  dailyBudgetUsd: number;
  perVisitorDaily: number;
  dailyBrowserSec: number;
}
export interface LedgerDay {
  spendUsd: number;
  browserSec: number;
  audits: number;
  visitors: Record<string, number>;
}
export type Verdict =
  | { allowed: true; vision: boolean; reason?: "budget" }
  | { allowed: false; vision: false; reason: "visitor_limit" | "browser_limit" };

export function decide(d: LedgerDay, visitor: string, l: Limits, est: { usd: number; browserSec: number }): Verdict {
  if ((d.visitors[visitor] ?? 0) >= l.perVisitorDaily) return { allowed: false, vision: false, reason: "visitor_limit" };
  if (d.browserSec + est.browserSec > l.dailyBrowserSec) return { allowed: false, vision: false, reason: "browser_limit" };
  // Over the model budget the audit still runs, with measured checks only.
  if (d.spendUsd + est.usd > l.dailyBudgetUsd) return { allowed: true, vision: false, reason: "budget" };
  return { allowed: true, vision: true };
}

export function limitsFrom(env: { DAILY_BUDGET_USD?: string; PER_VISITOR_DAILY?: string; DAILY_BROWSER_SEC?: string }): Limits {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    dailyBudgetUsd: num(env.DAILY_BUDGET_USD, 0.5),
    perVisitorDaily: num(env.PER_VISITOR_DAILY, 5),
    dailyBrowserSec: num(env.DAILY_BROWSER_SEC, 480),
  };
}
