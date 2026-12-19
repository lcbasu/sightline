// Sightline browser UI. Bundled to public/app.js by `npm run build:ui`.
import type { AuditResult, Finding } from "../core/types";
import { issueMarkdown } from "../core/report";
import { CRITERIA } from "../core/wcag";

interface ExampleMeta { id: string; title: string; url: string; findings: number; rejected: number; costUsd: number; modelSource: string }

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const report = $("#report");
let live = false;

const SRC_LABEL: Record<string, string> = { vision: "Seen by Nemotron VL", dom: "DOM", pixels: "Measured pixels", geometry: "Layout geometry" };

async function status() {
  const el = $("#status");
  try {
    const s = (await (await fetch("/api/status")).json()) as { live: boolean; models: { vision: string } };
    live = Boolean(s.live);
    el.classList.toggle("live", live);
    el.innerHTML = live
      ? `<span class="dot" aria-hidden="true"></span>Live: ${esc(s.models.vision)} on Nebius Token Factory`
      : `<span class="dot" aria-hidden="true"></span>Examples mode: live vision switches on when the Token Factory key is set`;
  } catch {
    el.innerHTML = `<span class="dot" aria-hidden="true"></span>Examples mode (API unreachable)`;
  }
}

async function examples() {
  const list = $("#example-list");
  try {
    const items: ExampleMeta[] = await (await fetch("/examples/index.json")).json();
    const provenance = items.some((i) => i.modelSource === "recording");
    if (provenance) {
      $("#examples-note").textContent =
        "Pre-computed on our test pages so you can see results without spending credits. Labelled: these replay recorded model responses; live audits call Token Factory.";
    }
    list.innerHTML = items
      .map(
        (i) => `<li><button class="example" type="button" data-example="${esc(i.id)}">
          <span class="thumb" aria-hidden="true" style="background-image:url('/examples/${esc(i.id)}.jpg')"></span>
          <span class="body"><span class="t">${esc(i.title)}</span>
          <span class="m">${i.findings} verified failures · ${i.rejected} model claims rejected</span><br>
          <span class="tag">${i.modelSource === "recording" ? "Example · replayed model response" : "Example · recorded live run"}</span></span>
        </button></li>`,
      )
      .join("");
  } catch {
    list.innerHTML = "<li>Examples could not be loaded.</li>";
  }
}

function pct(n: number, of: number) {
  return `${((n / of) * 100).toFixed(3)}%`;
}

function cropStyle(r: AuditResult, f: Finding) {
  const pad = 14;
  const x = Math.max(0, f.rect.x - pad), y = Math.max(0, f.rect.y - pad);
  const w = Math.min(r.viewport.width - x, f.rect.w + pad * 2), h = f.rect.h + pad * 2;
  const scale = Math.min(150 / w, 96 / h, 1.5);
  return `background-image:url('${r.screenshot}');background-size:${r.viewport.width * scale}px auto;background-position:${-x * scale + (150 - w * scale) / 2}px ${-y * scale + (96 - h * scale) / 2}px`;
}

function diff(p: NonNullable<Finding["patch"]>) {
  const lines = [...p.before.split("\n").map((l) => `<span class="del">- ${esc(l)}</span>`), ...p.after.split("\n").map((l) => `<span class="add">+ ${esc(l)}</span>`)];
  return lines.join("\n");
}

function banner(r: AuditResult) {
  if (r.mode === "example" && r.modelSource === "recording")
    return `<p class="banner">Example audit. Model responses are <strong>replayed from a recording</strong>; the rendering, DOM checks, pixel measurements and verifier ran for real.</p>`;
  if (r.mode === "example") return `<p class="banner">Example audit recorded from a live Token Factory run.</p>`;
  if (r.modelSource === "none") {
    const why = r.visionOff === "budget" ? "today's model budget for the public demo is used up" : r.visionOff === "error" ? "Token Factory did not answer in time" : "the Token Factory key is not set yet";
    return `<p class="banner">Measured checks only: ${why}. Vision findings (icons, images of text, colour-only meaning) are missing from this run.</p>`;
  }
  return `<p class="banner live">Live audit: ${esc(r.usage.map((u) => u.model).join(" + "))} on Nebius Token Factory.</p>`;
}

function render(r: AuditResult, id?: string) {
  const H = r.pageHeight;
  const tokens = r.totals.promptTokens + r.totals.completionTokens;
  report.hidden = false;
  report.innerHTML = `
    <div class="r-head">
      <div><h2 id="report-title">${esc(r.title || "Untitled page")}</h2><p class="r-url">${esc(r.url)}</p></div>
      <div class="r-actions">
        <button class="btn light" type="button" id="copy-issue">Copy as GitHub issue</button>
        ${id ? `<a class="btn light" href="/api/audit/${esc(id)}.md">Download Markdown</a>` : ""}
      </div>
    </div>
    ${banner(r)}
    <div class="meter" role="group" aria-label="Audit summary">
      <div><b>${r.findings.length}</b><span>verified failures</span></div>
      <div><b>${r.rejected.length}</b><span>model claims rejected</span></div>
      <div><b>${tokens.toLocaleString()}</b><span>Token Factory tokens</span></div>
      <div><b>$${r.totals.costUsd.toFixed(4)}</b><span>model cost</span></div>
      <div><b>${(r.totals.ms / 1000).toFixed(1)}s</b><span>${r.mode === "example" ? "pipeline time (replay)" : "total time"}</span></div>
    </div>
    <div class="r-body">
      <div class="shot">
        <img src="${r.screenshot}" alt="Screenshot of the audited page with ${r.findings.length} numbered findings">
        ${r.findings
          .map(
            (f, i) => `<button class="pin" type="button" data-f="${i}" aria-label="Finding ${i + 1}: ${esc(f.title)}"
            style="left:${pct(f.rect.x, r.viewport.width)};top:${pct(f.rect.y, H)};width:${pct(Math.max(f.rect.w, 14), r.viewport.width)};height:${pct(Math.max(f.rect.h, 14), H)}"><span aria-hidden="true">${i + 1}</span></button>`,
          )
          .join("")}
      </div>
      <div>
        ${r.findings.length === 0 ? `<p class="empty">No verified failures in the checks Sightline runs. ${r.rejected.length ? `${r.rejected.length} model claims were tested and rejected.` : ""}</p>` : ""}
        <ol class="findings">
          ${r.findings
            .map(
              (f, i) => `<li class="f" id="f-${i}" tabindex="-1">
              <div class="f-top"><span class="num" aria-hidden="true">${i + 1}</span><div>
                <h3><span class="visually-hidden">Finding ${i + 1}: </span>${esc(f.title)}</h3>
                <p class="crit"><a href="${f.criterionUrl ?? CRITERIA[f.type].url}" target="_blank" rel="noopener">WCAG ${esc(f.criterion)} ${esc(f.criterionName)}</a> · Level ${f.level} · <code>${esc(f.selector)}</code></p>
              </div></div>
              <div class="f-mid">
                <div class="crop" role="img" aria-label="Crop of the element" style="${cropStyle(r, f)}"></div>
                <div>
                  <p class="detail">${esc(f.detail)}</p>
                  ${f.measured ? `<span class="measured">${esc(f.measured)}</span>` : ""}
                  <div class="srcs" aria-label="Confirmed by">${f.sources.map((s) => `<span class="src ${s}">${SRC_LABEL[s] ?? s}</span>`).join("")}</div>
                </div>
              </div>
              ${f.patch ? `<details class="patch" open><summary>Fix (${f.patch.by === "model" ? "written by Nemotron 3.5 Lightning" : "computed"})</summary><pre class="diff">${diff(f.patch)}</pre><p class="pnote">${esc(f.patch.note)}</p></details>` : ""}
            </li>`,
            )
            .join("")}
        </ol>
        ${r.rejected.length ? `<details class="rejected"><summary>Rejected by the verifier (${r.rejected.length})</summary><p class="pnote">The model said these, but the DOM, styles or pixels did not back them up, so they are not reported.</p><ul>
          ${r.rejected.map((x) => `<li><strong>${esc(x.claim.type.replace(/_/g, " "))}</strong> on mark #${x.claim.element}: “${esc(x.claim.evidence)}” <span class="why">→ ${esc(x.reason)}</span></li>`).join("")}
        </ul></details>` : ""}
      </div>
    </div>`;
  const activate = (i: number, scroll: boolean) => {
    report.querySelectorAll(".pin, .f").forEach((n) => n.classList.remove("active"));
    report.querySelector(`.pin[data-f="${i}"]`)?.classList.add("active");
    const card = report.querySelector<HTMLElement>(`#f-${i}`);
    card?.classList.add("active");
    if (scroll && card) {
      card.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
      card.focus({ preventScroll: true });
    }
  };
  report.querySelectorAll<HTMLButtonElement>(".pin").forEach((b) => b.addEventListener("click", () => activate(Number(b.dataset.f), true)));
  $("#copy-issue").addEventListener("click", async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    await navigator.clipboard.writeText(issueMarkdown(r, id ? `${location.origin}/?audit=${id}` : undefined));
    btn.textContent = "Copied";
    setTimeout(() => (btn.textContent = "Copy as GitHub issue"), 1800);
  });
  report.focus();
}

function loading(text: string) {
  report.hidden = false;
  report.innerHTML = `<div class="loading" role="status"><span class="spin" aria-hidden="true"></span>${esc(text)}</div>`;
  report.scrollIntoView({ block: "start" });
}

async function runAudit(url: string) {
  const err = $("#url-error");
  const go = $<HTMLButtonElement>("#go");
  err.textContent = "";
  go.disabled = true;
  loading(live ? "Rendering the page, asking Nemotron 3.5 Super VL, verifying every claim… (about 15–40 seconds)" : "Rendering the page and running measured checks…");
  try {
    const res = await fetch("/api/audit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    const j = (await res.json()) as { id: string; result: AuditResult; message?: string };
    if (!res.ok) {
      report.hidden = true;
      err.textContent = j.message ?? "The audit failed.";
      $("#url").focus();
      return;
    }
    history.replaceState(null, "", `/?audit=${j.id}`);
    render(j.result, j.id);
  } catch {
    report.hidden = true;
    err.textContent = "Network error. Please try again.";
  } finally {
    go.disabled = false;
  }
}

async function openExample(id: string) {
  loading("Loading example…");
  const r: AuditResult = await (await fetch(`/examples/${id}.json`)).json();
  r.url = new URL(r.url, location.origin).toString();
  history.replaceState(null, "", `/?example=${id}`);
  render(r);
}

$("#audit-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $<HTMLInputElement>("#url").value.trim();
  if (!v) {
    $("#url-error").textContent = "Enter the address of a public web page.";
    $("#url").focus();
    return;
  }
  runAudit(v);
});
document.querySelectorAll<HTMLButtonElement>("[data-fixture]").forEach((b) =>
  b.addEventListener("click", () => {
    const u = `${location.origin}/fixtures/${b.dataset.fixture}.html`;
    $<HTMLInputElement>("#url").value = u;
    runAudit(u);
  }),
);
$("#example-list").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-example]");
  if (b) openExample(b.dataset.example!);
});

await Promise.all([status(), examples()]);
const qs = new URLSearchParams(location.search);
if (qs.get("example")) openExample(qs.get("example")!);
else if (qs.get("audit")) {
  const res = await fetch(`/api/audit/${encodeURIComponent(qs.get("audit")!)}`);
  if (res.ok) render(await res.json(), qs.get("audit")!);
}
