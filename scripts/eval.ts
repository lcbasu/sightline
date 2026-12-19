// npm run eval            → replayed recordings (no key, no cost)
// npm run eval -- --live  → real Token Factory calls (needs NEBIUS_API_KEY; about $0.01 for all four)
import { readFileSync } from "node:fs";
import { ReplayClient, TokenFactoryClient } from "../src/core/llm";
import { FIXTURES, fuzzVerifier, loadGroundTruth, runFixtures, score, summarise } from "../src/node/evaluate";

const live = process.argv.includes("--live");
const client = live
  ? new TokenFactoryClient(process.env.NEBIUS_API_KEY ?? "")
  : new ReplayClient(JSON.parse(readFileSync("test/recordings/fixtures.json", "utf8")));
const gt = loadGroundTruth();
const { results, captures } = await runFixtures(client);
const baseline = (await import("../src/core/pipeline")).auditCapture;
const scores = FIXTURES.map((f) => score(f, results[f], gt));
for (const s of scores) {
  console.log(`${s.fixture.padEnd(10)} findings=${s.findings} tp=${s.tp} fp=${s.fp.length} missed=${s.missed.length} rejected-claims=${s.rejected}`);
  for (const x of s.fp) console.log(`   FP ${x.type} #${x.element} ${x.gt ?? ""} ${x.selector}${x.fromVision ? " (vision)" : ""}`);
  for (const m of s.missed) console.log(`   MISSED ${m}`);
  for (const r of results[s.fixture].rejected) console.log(`   rejected ${r.claim.type} #${r.claim.element}: ${r.reason}`);
}
const sum = summarise(scores, gt);
const cost = Object.values(results).reduce((s, r) => s + r.totals.costUsd, 0);
console.log(`\nprecision ${(sum.precision * 100).toFixed(1)}%  recall ${(sum.recall * 100).toFixed(1)}%  (${sum.tp} TP, ${sum.fp} FP, ${sum.groundTruth} ground-truth failures)`);
console.log(`model source: ${client.source}; cost for 4 audits $${cost.toFixed(5)} (avg $${(cost / 4).toFixed(5)})`);

// Baseline without any model: what DOM + pixel checks alone find.
const noModel = await Promise.all(FIXTURES.map((f) => baseline(captures[f], null, { key: f })));
const base = summarise(FIXTURES.map((f, i) => score(f, noModel[i], gt)), gt);
console.log(`without the vision model: precision ${(base.precision * 100).toFixed(1)}%  recall ${(base.recall * 100).toFixed(1)}%  (${base.tp} of ${base.groundTruth})`);

// Verifier under random claims.
const agg: Record<string, { sent: number; accepted: number; falseAccepts: number }> = {};
for (const f of FIXTURES) {
  for (const [t, v] of Object.entries(fuzzVerifier(f, captures[f], gt))) {
    const a = (agg[t] ??= { sent: 0, accepted: 0, falseAccepts: 0 });
    a.sent += v.sent; a.accepted += v.accepted; a.falseAccepts += v.falseAccepts;
  }
}
console.log("\nverifier fuzz (random claims; false accepts = accepted claims that are not real failures):");
let sent = 0, fa = 0;
for (const [t, v] of Object.entries(agg)) {
  sent += v.sent; fa += v.falseAccepts;
  console.log(`  ${t.padEnd(24)} sent=${v.sent} accepted=${v.accepted} falseAccepts=${v.falseAccepts} (${((v.falseAccepts / v.sent) * 100).toFixed(1)}%)`);
}
console.log(`  overall false-accept rate ${((fa / sent) * 100).toFixed(2)}% of ${sent} random claims`);
