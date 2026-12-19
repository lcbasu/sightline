// Builds the pre-computed example audits in public/examples/.
//   npm run examples            → replay test/recordings/fixtures.json (no key, no cost)
//   npm run examples -- --live  → call Token Factory for real, save the responses as the
//                                 new recordings, and label the examples as live runs.
//                                 REAL KEY NEEDED: NEBIUS_API_KEY in the environment.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { RecordingClient, ReplayClient, TokenFactoryClient, type ChatClient } from "../src/core/llm";
import { FIXTURES, runFixtures } from "../src/node/evaluate";

const TITLES: Record<string, string> = {
  cafe: "Bakery landing page",
  signup: "Bank sign-up form",
  dashboard: "Ops status dashboard",
  clean: "Clean trail blog (control page)",
};
const live = process.argv.includes("--live");
const recPath = "test/recordings/fixtures.json";
let client: ChatClient;
let recorder: RecordingClient | null = null;
if (live) {
  recorder = new RecordingClient(new TokenFactoryClient(process.env.NEBIUS_API_KEY ?? ""));
  client = recorder;
} else client = new ReplayClient(JSON.parse(readFileSync(recPath, "utf8")));

const { results } = await runFixtures(client);
mkdirSync("public/examples", { recursive: true });
const index = [];
for (const f of FIXTURES) {
  const r = results[f];
  r.url = `/fixtures/${f}.html`;
  r.findings = r.findings.map(({ gt: _gt, ...rest }) => rest);
  writeFileSync(`public/examples/${f}.json`, JSON.stringify(r));
  writeFileSync(`public/examples/${f}.jpg`, Buffer.from(r.screenshot.split(",")[1], "base64"));
  index.push({ id: f, title: TITLES[f], url: r.url, findings: r.findings.length, rejected: r.rejected.length, costUsd: r.totals.costUsd, modelSource: r.modelSource });
  console.log(`${f}: ${r.findings.length} findings, ${r.rejected.length} rejected, $${r.totals.costUsd.toFixed(5)}`);
}
writeFileSync("public/examples/index.json", JSON.stringify(index, null, 2));
if (recorder) {
  const prev = JSON.parse(readFileSync(recPath, "utf8"));
  writeFileSync(recPath, JSON.stringify({ ...prev, ...recorder.recorded, _provenance: `Recorded from Nebius Token Factory on ${new Date().toISOString()}.` }, null, 2));
  console.log(`saved ${Object.keys(recorder.recorded).length} real responses to ${recPath}`);
}
