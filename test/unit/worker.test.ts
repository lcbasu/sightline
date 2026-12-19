import { describe, expect, it } from "vitest";
import { checkUrl } from "../../src/worker/guard";
import { decide, limitsFrom } from "../../src/worker/limits";

describe("URL guard", () => {
  it.each([
    ["example.com", "https://example.com/"],
    ["http://example.com/a#frag", "http://example.com/a"],
    ["https://sub.example.co.uk:443/x?y=1", "https://sub.example.co.uk/x?y=1"],
  ])("accepts %s", (input, out) => {
    expect(checkUrl(input)).toEqual({ ok: true, url: out });
  });
  it.each(["localhost", "http://127.0.0.1/", "http://10.0.0.5", "http://192.168.1.1", "http://169.254.169.254/latest", "ftp://example.com", "javascript:alert(1)", "http://user:pw@example.com", "http://example.com:8080", "http://[::1]/", "https://intranet.internal", "not a url"])("blocks %s", (input) => {
    expect(checkUrl(input).ok).toBe(false);
  });
});

describe("budget policy", () => {
  const limits = limitsFrom({ DAILY_BUDGET_USD: "0.10", PER_VISITOR_DAILY: "2", DAILY_BROWSER_SEC: "60" });
  const est = { usd: 0.01, browserSec: 12 };
  const day = (p = {}) => ({ spendUsd: 0, browserSec: 0, audits: 0, visitors: {}, ...p });

  it("allows vision under budget", () => {
    expect(decide(day(), "v", limits, est)).toEqual({ allowed: true, vision: true });
  });
  it("falls back to measured checks over the model budget", () => {
    expect(decide(day({ spendUsd: 0.095 }), "v", limits, est)).toEqual({ allowed: true, vision: false, reason: "budget" });
  });
  it("blocks a visitor over their daily limit", () => {
    expect(decide(day({ visitors: { v: 2 } }), "v", limits, est).allowed).toBe(false);
  });
  it("blocks when browser time would exceed the cap", () => {
    expect(decide(day({ browserSec: 55 }), "v", limits, est)).toMatchObject({ allowed: false, reason: "browser_limit" });
  });
  it("uses safe defaults", () => {
    expect(limitsFrom({})).toEqual({ dailyBudgetUsd: 0.5, perVisitorDaily: 5, dailyBrowserSec: 480 });
  });
});
