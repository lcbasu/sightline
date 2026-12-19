// The grounding layer. Vision claims are kept only when the DOM, computed
// styles or measured pixels confirm them. Deterministic checks add findings
// that need no model at all.

import { contrast, isChromatic, over, parseColor, requiredRatio, round1, distance, type RGBA } from "./color";
import { CRITERIA, LINK_ONLY, TITLES } from "./wcag";
import type { ClaimType, ElementFact, Rect, Finding, PageCapture, Rejected, Source, VisionClaim, VisionResult } from "./types";

export const GENERIC_LINK = new Set([
  "click here", "here", "read more", "more", "learn more", "click", "link", "this", "details", "more info",
  "continue", "go", "see more", "find out more", "this page", "info",
]);
const MARKER = /(\*|required|optional|error|invalid|warning|success|ok\b|failed|down\b|up\b|online|offline|active|inactive|degraded|operational|outage)/i;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();

export interface Measures {
  contrast: Map<number, { ratio: number; need: number; how: "dom" | "pixels" }>;
}

export function measure(cap: PageCapture): Measures {
  const m = new Map<number, { ratio: number; need: number; how: "dom" | "pixels" }>();
  for (const e of cap.elements) {
    if (!e.text || !(e.kind === "text" || e.kind === "link" || e.kind === "control")) continue;
    if (e.bgKind !== "solid") continue;
    const fg = parseColor(e.fg);
    const bg = parseColor(e.bg);
    if (!fg || !bg) continue;
    const ratio = contrast(over(fg, bg), bg);
    m.set(e.id, { ratio, need: requiredRatio(e.fontSizePx, e.fontWeight), how: "dom" });
  }
  for (const p of cap.pixel) {
    const e = cap.elements.find((x) => x.id === p.id);
    if (!e) continue;
    m.set(p.id, { ratio: p.p10, need: requiredRatio(e.fontSizePx, e.fontWeight), how: "pixels" });
  }
  return { contrast: m };
}

/** Longest increasing subsequence; returns the set of indexes that are in it. */
export function lisIndexes(seq: number[]): Set<number> {
  const n = seq.length;
  const tails: number[] = [];
  const tailIdx: number[] = [];
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = seq[i];
    tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const keep = new Set<number>();
  let k = tailIdx[tails.length - 1] ?? -1;
  while (k >= 0) {
    keep.add(k);
    k = prev[k];
  }
  return keep;
}

/** Reading order from geometry: rows (overlapping vertical spans) top-down, then left-right. */
export function geometricOrder(els: ElementFact[]): number[] {
  const sorted = [...els].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const rows: ElementFact[][] = [];
  for (const e of sorted) {
    const row = rows.find((r) => {
      const top = Math.max(...r.map((x) => x.rect.y));
      const h = Math.min(...r.map((x) => x.rect.h), e.rect.h);
      return Math.abs(e.rect.y - top) < h * 0.6;
    });
    if (row) row.push(e);
    else rows.push([e]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.rect.x - b.rect.x)).map((e) => e.id);
}

/** Elements whose tab position breaks the given visual order. */
export function outOfOrder(focusables: ElementFact[], visual: number[]): Set<number> {
  const rank = new Map(visual.map((id, i) => [id, i]));
  const tab = focusables.filter((e) => rank.has(e.id)).sort((a, b) => a.tabIndexOrder - b.tabIndexOrder);
  const seq = tab.map((e) => rank.get(e.id)!);
  const keep = lisIndexes(seq);
  return new Set(tab.filter((_, i) => !keep.has(i)).map((e) => e.id));
}

function make(type: ClaimType, e: ElementFact, sources: Source[], extra: Partial<Finding>): Finding {
  const c = CRITERIA[type];
  return {
    id: `${type}-${e.id}`,
    type,
    criterion: c.id,
    criterionName: c.name,
    criterionUrl: c.url,
    level: c.level,
    severity: c.impact,
    element: e.id,
    selector: e.selector,
    title: TITLES[type],
    detail: "",
    sources,
    rect: e.rect,
    gt: e.gt,
    ...extra,
  };
}

/** Generic link text fails 2.4.4 only when nothing around it explains it; otherwise it is a 2.4.9 (AAA) issue. */
function linkCriterion(e: ElementFact): Partial<Finding> {
  const ctxWords = (e.context ?? "").split(/\s+/).filter((w) => w.length > 2).length;
  return ctxWords >= 3 ? { criterion: LINK_ONLY.id, criterionName: LINK_ONLY.name, criterionUrl: LINK_ONLY.url, level: LINK_ONLY.level, severity: LINK_ONLY.impact } : {};
}

const short = (s: string, n = 50) => (s.length > n ? s.slice(0, n) + "…" : s);

/** Findings that need no model: names, measured contrast, generic link text, positive tabindex. */
export function measuredFindings(cap: PageCapture, ms: Measures): Finding[] {
  const out: Finding[] = [];
  const els = cap.elements;
  for (const e of els) {
    if ((e.kind === "control" || e.kind === "link") && !e.name && !e.atHidden) {
      out.push(make("unnamed_control", e, ["dom"], {
        detail: `<${e.tag}> is focusable but its accessible name is empty, so a screen reader announces only "${e.kind === "link" ? "link" : "button"}".`,
      }));
    }
    const c = ms.contrast.get(e.id);
    if (c && c.ratio < c.need) {
      out.push(make("low_contrast", e, [c.how], {
        measured: `${round1(c.ratio)}:1 (needs ${c.need}:1)`,
        detail: c.how === "pixels"
          ? `Measured against the rendered pixels behind "${short(e.text)}": the worst 10% of the background gives ${round1(c.ratio)}:1.`
          : `Text colour ${e.fg} on ${e.bg} gives ${round1(c.ratio)}:1.`,
        severity: CRITERIA.low_contrast.impact + Math.min(20, (c.need - c.ratio) * 6),
      }));
    }
  }
  const links = els.filter((e) => e.kind === "link" && e.name);
  const byName = new Map<string, ElementFact[]>();
  for (const l of links) {
    const k = norm(l.name);
    byName.set(k, [...(byName.get(k) ?? []), l]);
  }
  for (const l of links) {
    const k = norm(l.name);
    const dupes = (byName.get(k) ?? []).filter((x) => x.href !== l.href);
    if (GENERIC_LINK.has(k) || (dupes.length > 0 && k.split(" ").length <= 3)) {
      out.push(make("ambiguous_link", l, ["dom"], {
        ...linkCriterion(l),
        detail: GENERIC_LINK.has(k)
          ? `Link text "${l.name}" says nothing about the destination when read out of context (screen-reader link lists).`
          : `"${l.name}" is used for ${dupes.length + 1} links that go to different places.`,
      }));
    }
  }
  const focusables = els.filter((e) => e.tabIndexOrder >= 0);
  const geoBad = outOfOrder(focusables, geometricOrder(focusables));
  for (const e of focusables) {
    if (geoBad.has(e.id) && (e.tabindexAttr ?? 0) > 0) {
      out.push(make("reading_order", e, ["dom", "geometry"], {
        detail: `tabindex="${e.tabindexAttr}" pulls this element to position ${e.tabIndexOrder + 1} in the keyboard order, away from where it sits on screen.`,
      }));
    }
  }
  return out;
}

function intersects(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function words(s: string) {
  return norm(s).split(" ").filter((w) => w.length >= 3);
}

function peersDiffer(e: ElementFact, els: ElementFact[], pick: (x: ElementFact) => RGBA | null): boolean {
  const mine = pick(e);
  if (!isChromatic(mine)) return false;
  const peers = els.filter((x) => x.id !== e.id && x.tag === e.tag && x.kind === e.kind).map(pick).filter((c): c is RGBA => !!c);
  if (peers.length === 0) return false;
  const same = peers.filter((p) => distance(p, mine!) < 40).length;
  return same < peers.length / 2;
}

/** Check one vision claim against the DOM and measurements. */
export function verifyClaim(
  claim: VisionClaim,
  cap: PageCapture,
  ms: Measures,
): { ok: true; finding: Finding } | { ok: false; reason: string } {
  const e = cap.elements.find((x) => x.id === claim.element);
  if (!e) return { ok: false, reason: `There is no element #${claim.element} on the page.` };
  const vs: Source[] = ["vision"];
  switch (claim.type) {
    case "unnamed_control": {
      if (e.kind !== "control" && e.kind !== "link") return { ok: false, reason: `#${e.id} is a ${e.kind}, not a control.` };
      if (e.name) return { ok: false, reason: `The DOM already names it "${short(e.name)}".` };
      return { ok: true, finding: make("unnamed_control", e, [...vs, "dom"], {
        detail: `Icon-only <${e.tag}> with an empty accessible name. ${claim.evidence}`.trim(),
        suggestion: claim.suggested_label,
      }) };
    }
    case "low_contrast": {
      const c = ms.contrast.get(e.id);
      if (!c) return { ok: false, reason: `#${e.id} has no text colour and background the verifier can measure.` };
      if (c.ratio >= c.need) return { ok: false, reason: `Measured ${round1(c.ratio)}:1 (${c.how}), which passes ${c.need}:1.` };
      return { ok: true, finding: make("low_contrast", e, [...vs, c.how], {
        measured: `${round1(c.ratio)}:1 (needs ${c.need}:1)`,
        detail: `${claim.evidence} Measured ${round1(c.ratio)}:1 from the ${c.how === "pixels" ? "rendered pixels" : "computed colours"}.`,
        severity: CRITERIA.low_contrast.impact + Math.min(20, (c.need - c.ratio) * 6),
      }) };
    }
    case "image_of_text": {
      if (e.kind !== "image") return { ok: false, reason: `#${e.id} is a ${e.kind}, not an image.` };
      const seen = words(claim.visible_text ?? "");
      if (seen.length < 2) return { ok: false, reason: "The model did not read enough words in the image to check." };
      // Reading pixels is perception the DOM cannot confirm, so low-confidence reads are not accepted.
      const textBar = e.cssBackground ? 0.85 : 0.6;
      if (claim.confidence < textBar) return { ok: false, reason: `Model confidence ${claim.confidence} is below the ${textBar} bar for reading text in images.` };
      const alt = new Set(words(e.name));
      const covered = seen.filter((w) => alt.has(w)).length / seen.length;
      if (covered >= 0.5) return { ok: false, reason: `The text alternative "${short(e.name)}" already carries the words.` };
      // Words that exist as real HTML text laid over the image are not an image of text.
      const overlay = new Set(cap.elements.filter((x) => x.kind !== "image" && x.text && intersects(x.rect, e.rect)).flatMap((x) => words(x.text)));
      if (seen.filter((w) => overlay.has(w)).length / seen.length >= 0.5) return { ok: false, reason: "Those words are real HTML text on top of the image, not pixels in it." };
      return { ok: true, finding: make("image_of_text", e, [...vs, "dom"], {
        detail: `The image shows "${short(claim.visible_text ?? "", 80)}" but its text alternative is ${e.name ? `"${short(e.name)}"` : "empty"}.`,
        suggestion: claim.visible_text,
      }) };
    }
    case "meaningful_image_hidden": {
      if (e.kind !== "image") return { ok: false, reason: `#${e.id} is a ${e.kind}, not an image.` };
      const hidden = e.atHidden || e.alt === null || (e.alt ?? "").trim() === "";
      if (!hidden) return { ok: false, reason: `It is not hidden: its alt text is "${short(e.alt ?? e.name)}".` };
      // A judgment call the DOM cannot settle, so the bar is high (higher still for CSS backgrounds behind real text).
      const bar = e.cssBackground ? 0.85 : 0.7;
      if (!claim.description || claim.confidence < bar) return { ok: false, reason: `Decorative or informative is a judgment call; model confidence ${claim.confidence} is below the ${bar} bar.` };
      return { ok: true, finding: make("meaningful_image_hidden", e, [...vs, "dom"], {
        detail: `${e.alt === null ? "The image has no alt attribute" : e.cssBackground ? "It is a CSS background, invisible to screen readers" : "The image is marked decorative (alt=\"\")"}, but it shows: ${claim.description}`,
        suggestion: claim.description,
      }) };
    }
    case "color_only": {
      const cue = MARKER.test(`${e.name} ${e.text}`);
      if (e.kind === "swatch") {
        if (e.name || e.text) return { ok: false, reason: `It has a text cue: "${short(e.name || e.text)}".` };
        return { ok: true, finding: make("color_only", e, [...vs, "dom"], {
          detail: `A ${e.rect.w}×${e.rect.h}px coloured mark (${e.bg}) with no text or accessible name. ${claim.evidence}`.trim(),
        }) };
      }
      if (cue) return { ok: false, reason: `It has a text cue: "${short(e.name || e.text)}".` };
      if (e.kind === "link") return { ok: false, reason: "Standalone links are identified by text and position; the inline-link (F73) check is not implemented, so the claim is not accepted." };
      if (e.kind === "image") return { ok: false, reason: "Colour inside an image cannot be checked against the DOM." };
      const field = ["input", "select", "textarea"].includes(e.tag);
      if (e.kind === "control" && !field) return { ok: false, reason: `It is a control with the visible text "${short(e.name)}", so colour is emphasis, not the only cue.` };
      const fgDiff = !field && peersDiffer(e, cap.elements, (x) => parseColor(x.fg));
      const borderDiff = field && peersDiffer(e, cap.elements, (x) => parseColor(x.borderColor));
      if (!fgDiff && !borderDiff) return { ok: false, reason: "Its colour matches similar elements, so colour is not carrying extra meaning." };
      return { ok: true, finding: make("color_only", e, [...vs, "dom"], {
        detail: `Only its ${borderDiff ? "border" : "text"} colour (${borderDiff ? e.borderColor : e.fg}) sets it apart from similar elements. ${claim.evidence}`.trim(),
      }) };
    }
    case "ambiguous_link": {
      if (e.kind !== "link") return { ok: false, reason: `#${e.id} is a ${e.kind}, not a link.` };
      const k = norm(e.name);
      const dup = cap.elements.some((x) => x.kind === "link" && x.id !== e.id && norm(x.name) === k && x.href !== e.href);
      if (!GENERIC_LINK.has(k) && !dup) return { ok: false, reason: `Link text "${short(e.name)}" is already descriptive.` };
      return { ok: true, finding: make("ambiguous_link", e, [...vs, "dom"], {
        ...linkCriterion(e),
        detail: `Link text "${e.name}" is vague out of context. ${claim.evidence}`.trim(),
        suggestion: claim.suggested_label,
      }) };
    }
    default:
      return { ok: false, reason: `Claim type ${claim.type} is not accepted as a direct claim.` };
  }
}

export interface Verified {
  findings: Finding[];
  rejected: Rejected[];
  verifiedClaims: number;
  measuredOnly: number;
}

/** Merge measured findings with vision claims the verifier accepts. */
export function verifyAll(cap: PageCapture, vision: VisionResult | null): Verified {
  const ms = measure(cap);
  const byKey = new Map<string, Finding>();
  for (const f of measuredFindings(cap, ms)) byKey.set(f.id, f);
  const measuredIds = new Set(byKey.keys());
  const rejected: Rejected[] = [];
  let verifiedClaims = 0;

  for (const claim of vision?.claims ?? []) {
    const r = verifyClaim(claim, cap, ms);
    if (!r.ok) {
      rejected.push({ claim, reason: r.reason });
      continue;
    }
    verifiedClaims++;
    const prev = byKey.get(r.finding.id);
    if (prev) {
      prev.sources = [...new Set([...prev.sources, ...r.finding.sources])];
      prev.suggestion ??= r.finding.suggestion;
      if (r.finding.detail.length > prev.detail.length && r.finding.type !== "low_contrast") prev.detail = r.finding.detail;
    } else byKey.set(r.finding.id, r.finding);
  }

  // Reading order: flag elements out of place against BOTH the model's visual order and geometry.
  if (vision && vision.visual_order.length >= 3) {
    const focusables = cap.elements.filter((e) => e.tabIndexOrder >= 0);
    const known = new Set(focusables.map((e) => e.id));
    const vo = vision.visual_order.filter((id) => known.has(id));
    const visBad = outOfOrder(focusables, vo);
    const geoBad = outOfOrder(focusables, geometricOrder(focusables));
    for (const e of focusables) {
      if (!visBad.has(e.id)) continue;
      const key = `reading_order-${e.id}`;
      if (!geoBad.has(e.id)) {
        rejected.push({
          claim: { type: "reading_order", element: e.id, evidence: "Visual order from the model puts this element elsewhere.", confidence: 0.5 },
          reason: "Geometry does not confirm the order break.",
        });
        continue;
      }
      verifiedClaims++;
      const prev = byKey.get(key);
      if (prev) prev.sources = [...new Set([...prev.sources, "vision" as Source])];
      else byKey.set(key, make("reading_order", e, ["vision", "geometry", "dom"], {
        detail: `Keyboard focus reaches "${short(e.name || e.tag)}" at step ${e.tabIndexOrder + 1}, but on screen it sits elsewhere in the reading order.`,
      }));
    }
  }

  const findings = [...byKey.values()]
    .map((f) => ({ ...f, severity: Math.min(100, Math.round(f.severity + 5 * (f.sources.length - 1))) }))
    .sort((a, b) => b.severity - a.severity || a.rect.y - b.rect.y);
  const measuredOnly = findings.filter((f) => measuredIds.has(f.id) && !f.sources.includes("vision")).length;
  return { findings, rejected, verifiedClaims, measuredOnly };
}
