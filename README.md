# Sightline

**Accessibility audits that look at the page.** Sightline renders a web page, looks at it with **NVIDIA Nemotron 3.5 Super VL** on **Nebius Token Factory**, and keeps only the WCAG 2.2 failures it can prove against the DOM, computed styles and measured pixels. Every finding comes with a code fix.

Live demo: **https://sightline.lokesh-4ec.workers.dev**

Built for the [Nebius AI Builder Hackathon](https://nebiusaibuilderhackathon.devpost.com).

## Why

Static linters such as axe read the DOM. They cannot see that white text sits on the bright half of a photo, that a magnifier icon is a search button, that a status column is three coloured dots, or that a promo banner is a picture of words. Those are the failures disabled users hit and the ones lawsuits cite. The European Accessibility Act has applied to consumer products and services in the EU since 28 June 2025, and US ADA web lawsuits run in the thousands each year.

Vision models can see these problems, but they also invent them. Sightline treats the model as a witness, not a judge: each claim must survive a check against the page itself.

## How it works

```mermaid
flowchart LR
  U[URL] --> R[Cloudflare Browser Rendering<br/>1280px render]
  R --> C[Collector<br/>names, roles, colours, tab order, boxes]
  R --> P[Pixel lab<br/>contrast vs real pixels, numbered marks]
  C --> V
  P --> V[Nemotron 3.5 Super VL<br/>Token Factory, one image + mark table]
  V --> G{Verifier<br/>DOM + styles + pixels + geometry}
  C --> G
  P --> G
  G -->|confirmed| F[Findings]
  G -->|unproven| X[Rejected, with reason]
  F --> L[Nemotron 3.5 Lightning<br/>Token Factory, batched patches]
  L --> O[Report + GitHub issue]
```

1. **Render.** Cloudflare Browser Rendering loads the page. An in-page collector records every control, link, image, text block and colour swatch: accessible name (accname approximation), role, computed colours, resolved background, font size, keyboard tab order and position.
2. **Measure.** In a blank page of the same browser, the screenshot is decoded on a canvas. Text over images is measured against the real pixels behind it (worst 10 % of background pixels, anti-aliased edges excluded). Numbered marks are drawn for the model.
3. **Look.** One call to `nvidia/Nemotron-3.5-Super-VL` with the marked screenshot and a compact table of marks, using JSON-schema structured output. It returns claims (unnamed icon controls with the label they should have, low contrast, images of text with the words it reads, informative images hidden from screen readers, colour-only meaning, vague links) plus the visual reading order.
4. **Prove.** `src/core/verify.ts` accepts a claim only if the DOM and measurements agree: a control must really have an empty name; contrast must measure below 4.5:1 (3:1 for large text); an image-of-text claim needs words the alt text lacks and that are not real HTML text over the image; a colour-only claim needs a coloured mark with no text or a field whose colour alone differs from its peers; reading order is flagged only where the model's visual order and layout geometry both disagree with the tab order. Everything else is rejected and shown with the reason.
5. **Fix.** One batched call to `nvidia/Nemotron-3_5-Lightning` writes minimal HTML/CSS/ARIA patches. Patches are validated (no script, must actually add a name or alt) and fall back to deterministic templates. Contrast fixes on solid colours are computed exactly.

Deterministic checks also run on their own, so the audit degrades to "measured checks only" if the key is missing, the daily budget is spent or Token Factory is busy.

## Nebius products used

| Product | How Sightline uses it |
|---|---|
| **Nebius Token Factory**, `nvidia/Nemotron-3.5-Super-VL` | The perception step: one direct call per audit to `https://api.tokenfactory.nebius.com/v1/chat/completions` with the marked screenshot, a stable system prompt first (so Token Factory's automatic prefix cache can bill it at the cached rate) and `response_format: json_schema`. |
| **Nebius Token Factory**, `nvidia/Nemotron-3_5-Lightning` | The code step: one batched call per audit that writes patches for all verified findings, JSON output. A 30B model at $0.06 / $0.24 per 1M tokens instead of the 120B VL model. |

No router or proxy: `src/core/llm.ts` calls Token Factory directly with `fetch`, retries 429/529 with jittered backoff, and records `usage` (including `prompt_tokens_details.cached_tokens`) for per-audit cost.

Prices used for cost accounting (public endpoint, base flavor, per 1M tokens, checked 19 Dec 2026 on nebius.com/models): Super VL $0.30 input, $0.06 cached, $0.90 output; Lightning $0.06 input, $0.03 cached, $0.24 output.

## Results on the test fixtures

`public/fixtures/` holds four pages written for this project: a bakery landing page, a bank sign-up form and an ops dashboard with 22 deliberate failures (labelled `data-gt`, never shown to the model), plus a clean control page.

| Measure | Result |
|---|---|
| DOM + pixel checks alone (no model) | 13 of 22 failures, 0 false positives |
| With the vision step (replayed responses) | 22 of 22, 0 false positives, 18 of 18 planted hallucinations rejected |
| Verifier under 8,000 random claims | 0.29 % accepted that were not real failures (all in the two perception-only types: image of text, informative image) |
| Estimated cost per audit | about $0.002 (≈4k prompt + ≈0.7k completion tokens on Super VL, ≈0.9k + 0.6k on Lightning) |

**Read this honestly:** the model responses in `test/recordings/fixtures.json` were hand-written before an API key existed, so the 22/22 row measures the pipeline and the verifier, not Nemotron's eyesight. The verifier and no-model rows do not depend on any model output. `npm run eval -- --live` re-runs the same fixtures against Token Factory and prints the real precision and token cost.

## Run it

Requirements: Node 22, and for local audits a Chromium that Playwright can launch.

```bash
npm ci
npx playwright-core install chromium   # once, for tests and local audits
npm test                               # unit tests
npm run test:e2e                       # real browser, replayed model, no key needed
npm run eval                           # precision / recall / verifier fuzz report
```

With a Token Factory key (create one at https://tokenfactory.nebius.com):

```bash
export NEBIUS_API_KEY=...              # never commit it
npm run eval -- --live                 # real precision on the fixtures, ~$0.01
npm run examples -- --live             # re-record examples and recordings from real responses
```

### Deploy (Cloudflare Workers)

```bash
wrangler kv namespace create sightline-cache   # put the id in wrangler.jsonc
npm run deploy
wrangler secret put NEBIUS_API_KEY             # switches live vision on
```

The Worker uses Workers static assets (UI, examples, fixtures), Browser Rendering (`BROWSER`), KV (`CACHE`, audit results for 7 days) and one Durable Object (`LEDGER`) that enforces a hard daily model budget (`DAILY_BUDGET_USD`, default $0.50), audits per visitor per day (`PER_VISITOR_DAILY`, default 5) and browser seconds per day (`DAILY_BROWSER_SEC`, default 480, under the Workers Free 10-minute allowance). Over budget, audits still run with measured checks only.

## API

- `POST /api/audit` `{ "url": "https://…" }` → `{ id, cached, result }`
- `GET /api/audit/:id` → the stored result; `GET /api/audit/:id.md` → GitHub-issue Markdown
- `GET /api/status` → live mode, models, today's spend and limits

## Limits

Sightline covers a subset of WCAG 2.2 (1.1.1, 1.4.1, 1.4.3, 2.4.3, 2.4.4/2.4.9, 4.1.2) on one 1280px viewport, top 2,400px. It does not test keyboard traps, screen-reader output, motion or mobile layouts, and it does not replace testing with disabled people.

## Docs

- `docs/submission.html`: Devpost fields, architecture, results, feedback drafts
- `docs/film-plan.html`: video script, scenes (`film/`), render steps

## Licence

MIT, see [LICENSE](LICENSE).
