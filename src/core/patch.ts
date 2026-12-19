// Code fixes. A small, cheap text model (Nemotron 3.5 Lightning) writes the
// patches in one batched call; deterministic templates are the fallback and
// the safety net for any model patch that fails validation.

import { contrast, over, parseColor, requiredRatio, round1, type RGBA } from "./color";
import { MODELS, extractJson, type CallMeta, type ChatClient, type ChatResponse } from "./llm";
import type { ElementFact, Finding } from "./types";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Opening tag only (patches stay small and reviewable). */
export function openTag(html: string): string {
  const m = html.match(/^<[^>]+>/);
  return m ? m[0] : html.slice(0, 200);
}

function addAttr(tag: string, attr: string): string {
  return tag.replace(/^<([a-zA-Z0-9-]+)/, `<$1 ${attr}`);
}

/** Nearest colour along the fg→black or fg→white line that meets `need` on `bg`. */
export function passingColor(fg: RGBA, bg: RGBA, need: number): RGBA | null {
  for (const target of [[0, 0, 0], [255, 255, 255]] as const) {
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const c: RGBA = [fg[0] + (target[0] - fg[0]) * t, fg[1] + (target[1] - fg[1]) * t, fg[2] + (target[2] - fg[2]) * t, 1];
      if (contrast(c, bg) >= need + 0.05) return c.map((v, i) => (i < 3 ? Math.round(v) : 1)) as RGBA;
    }
  }
  return null;
}
const hex = (c: RGBA) => "#" + c.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");

export function templatePatch(f: Finding, e: ElementFact): NonNullable<Finding["patch"]> {
  const before = openTag(e.html);
  const p = (after: string, note: string) => ({ before, after, note, by: "template" as const });
  switch (f.type) {
    case "unnamed_control": {
      const label = f.suggestion || "Describe the action";
      return p(addAttr(before, `aria-label="${esc(label)}"`) + (e.html.includes("<svg") ? "\n  <!-- and on the icon: <svg aria-hidden=\"true\" focusable=\"false\"> -->" : ""),
        f.suggestion ? `Label inferred from the icon by the vision model: "${label}".` : "Add a name that says what the control does.");
    }
    case "low_contrast": {
      const fg = parseColor(e.fg);
      const bg = parseColor(e.bg);
      const need = requiredRatio(e.fontSizePx, e.fontWeight);
      if (e.bgKind === "solid" && fg && bg) {
        const c = passingColor(over(fg, bg), bg, need);
        if (c) return { before: `${f.selector} { color: ${e.fg}; }`, after: `${f.selector} { color: ${hex(c)}; } /* ${round1(contrast(c, bg))}:1 on ${hex(bg)} */`, note: `Closest colour to the original that meets ${need}:1.`, by: "template" };
      }
      return { before: `${f.selector} { }`, after: `${f.selector} {\n  background: rgb(0 0 0 / 0.62); /* scrim behind the text */\n  padding: .15em .35em;\n  box-decoration-break: clone;\n}`, note: "Text sits on an image. A scrim keeps it readable wherever the image is light; re-run the audit to confirm.", by: "template" };
    }
    case "image_of_text":
      return p(before.replace(/\salt="[^"]*"/, "").replace(/^<img/, `<img alt="${esc(f.suggestion ?? "")}"`), "Put the words in the alt text, or better, render them as real HTML text over the image.");
    case "meaningful_image_hidden":
      return p(before.replace(/\salt="[^"]*"/, "").replace(/^<img/, `<img alt="${esc(f.suggestion ?? "Describe what the image shows")}"`), "Describe what the image tells a sighted user.");
    case "color_only":
      return e.kind === "swatch"
        ? p(`${addAttr(before, 'role="img" aria-label="Status: …"')}</${e.tag}><span class="status-text">…</span>`, "Add a visible word (and an accessible name) next to the colour.")
        : p(`${before}${e.text} <span aria-hidden="true">*</span><span class="visually-hidden">(required)</span>`, "Add a non-colour cue: a symbol, a word, or an icon with text.");
    case "ambiguous_link":
      return p(`${before}${esc(f.suggestion ?? "Say where the link goes")}</a>`, "Link text should make sense on its own.");
    case "reading_order":
      return p(before.replace(/\stabindex="\d+"/, ""), "Remove the positive tabindex and order the DOM the way it reads on screen.");
  }
}

export const PATCH_SYSTEM = `You write minimal HTML/CSS fixes for verified accessibility failures.
For each finding you get: id, WCAG criterion, the element's opening tag, and a hint.
Return JSON {"patches":[{"id":"...","after":"...","note":"..."}]}.
"after" replaces the opening tag (or a CSS rule for contrast). Keep the original attributes; change only what fixes the failure.
Use the hint text for labels and alt text. "note" is one short sentence for a developer. JSON only.`;

export interface PatchCall {
  raw: ChatResponse | null;
  modelPatches: number;
}

function valid(f: Finding, after: string, before: string): boolean {
  if (!after || after.trim() === before.trim() || after.length > 1200) return false;
  if (/<script|javascript:|on\w+=/i.test(after)) return false;
  if (f.type === "unnamed_control") return /aria-label(ledby)?=|>[^<\s]/.test(after);
  if (f.type === "image_of_text" || f.type === "meaningful_image_hidden") return /alt="[^"]{3,}"/.test(after);
  if (f.type === "reading_order") return !/tabindex="[1-9]/.test(after);
  return true;
}

/** Attach a patch to every finding. Uses the model when a client is given. */
export async function writePatches(
  findings: Finding[],
  els: ElementFact[],
  client: ChatClient | null,
  key = "patch",
  resolve?: CallMeta["resolve"],
): Promise<PatchCall> {
  const byId = new Map(els.map((e) => [e.id, e]));
  for (const f of findings) {
    const e = byId.get(f.element);
    if (e) f.patch = templatePatch(f, e);
  }
  // Contrast patches on solid colours are computed exactly; skip the model for those.
  const ask = findings.filter((f) => f.patch && !(f.type === "low_contrast" && byId.get(f.element)?.bgKind === "solid"));
  if (!client || ask.length === 0) return { raw: null, modelPatches: 0 };
  const items = ask.map((f) => ({
    id: f.id,
    criterion: `${f.criterion} ${f.criterionName}`,
    element: f.type === "low_contrast" ? f.selector : openTag(byId.get(f.element)!.html),
    hint: [f.suggestion, f.measured].filter(Boolean).join(" | ") || f.title,
  }));
  let raw: ChatResponse;
  try {
    raw = await client.chat(
      {
        model: MODELS.patch,
        temperature: 0.1,
        max_tokens: 2500,
        response_format: { type: "json_object" },
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          { role: "system", content: PATCH_SYSTEM },
          { role: "user", content: JSON.stringify(items) },
        ],
      },
      { key, resolve },
    );
  } catch {
    return { raw: null, modelPatches: 0 };
  }
  let n = 0;
  try {
    const j = JSON.parse(extractJson(raw.content)) as { patches?: { id: string; after: string; note?: string }[] };
    for (const p of j.patches ?? []) {
      const f = ask.find((x) => x.id === p.id);
      if (!f?.patch || !valid(f, String(p.after ?? ""), f.patch.before)) continue;
      f.patch = { before: f.patch.before, after: String(p.after), note: String(p.note ?? f.patch.note).slice(0, 200), by: "model" };
      n++;
    }
  } catch {
    /* keep templates */
  }
  return { raw, modelPatches: n };
}
