import { CLAIM_TYPES, type ElementFact, type PageCapture, type VisionClaim, type VisionResult } from "./types";
import { MODELS, extractJson, type ChatClient, type ChatResponse } from "./llm";

// Stable system prompt first so Token Factory's automatic prefix cache can reuse it.
export const VISION_SYSTEM = `You are an expert accessibility auditor (WCAG 2.2 A/AA) who looks at rendered web pages.
You receive ONE screenshot. Every element of interest has a thin magenta outline and a magenta tag with its number (the "mark").
You also receive a table of those marks with facts from the DOM.

Report only problems you can SEE and tie to a mark. Allowed claim types:
- unnamed_control: an icon-only button/link/input whose DOM name is empty. Give suggested_label: the name a sighted user would infer from the icon (e.g. "Search", "Open cart").
- low_contrast: text that is hard to read against what is visibly behind it (photos, gradients, pale colours).
- image_of_text: an image whose pixels contain words. Give visible_text: the words you read in the image.
- meaningful_image_hidden: an image marked hidden in the table (hidden=yes) that clearly conveys information (chart, diagram, product photo with text). Give description: what it conveys, in one sentence.
- color_only: meaning carried only by colour, e.g. coloured status dots with no text, required fields shown only by red labels, errors shown only by a red border.
- ambiguous_link: link text like "click here" or "read more" whose purpose is only clear from visual context. Give suggested_label: a descriptive replacement.
- reading_order: do not use as a claim; instead fill visual_order.

visual_order: the mark numbers of focusable elements (those with tab=N in the table) in the order a sighted reader meets them (top to bottom, left to right within a row, by visual grouping).

Rules: use only mark numbers from the table. Never invent elements. If unsure, leave it out; a verifier will reject claims it cannot confirm against the DOM and pixels.
confidence is 0..1. evidence is one short sentence about what you see.
Answer with JSON only, matching the schema.`;

export const VISION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["claims", "visual_order"],
  properties: {
    claims: {
      type: "array",
      maxItems: 40,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "element", "evidence", "confidence"],
        properties: {
          type: { type: "string", enum: CLAIM_TYPES.filter((t) => t !== "reading_order") },
          element: { type: "integer" },
          evidence: { type: "string" },
          suggested_label: { type: "string" },
          visible_text: { type: "string" },
          description: { type: "string" },
          confidence: { type: "number" },
        },
      },
    },
    visual_order: { type: "array", items: { type: "integer" } },
  },
};

const q = (s: string, n = 60) => JSON.stringify(s.length > n ? s.slice(0, n) + "…" : s);

/** One line per mark. Ground-truth labels and selectors never reach the model. */
export function elementTable(els: ElementFact[]): string {
  return els
    .map((e) => {
      const bits = [`#${e.id}`, e.kind, e.tag + (e.role ? `[role=${e.role}]` : ""), `name=${q(e.name)}`];
      if (e.text && e.text !== e.name) bits.push(`text=${q(e.text)}`);
      if (e.kind === "image") bits.push(`alt=${e.alt === null || e.alt === undefined ? "none" : q(e.alt)}`);
      if (e.atHidden) bits.push("hidden=yes");
      if (e.tabIndexOrder >= 0) bits.push(`tab=${e.tabIndexOrder}`);
      bits.push(`at=${e.rect.x},${e.rect.y} ${e.rect.w}x${e.rect.h}`);
      return bits.join(" ");
    })
    .join("\n");
}

/** Maps "@gt:" / "@name:" references in recordings to mark ids (replay only). */
export function resolver(cap: PageCapture) {
  return (kind: "gt" | "name", v: string) => {
    if (kind === "gt") return cap.elements.find((e) => e.gt === v)?.id ?? -1;
    const named = cap.elements.filter((e) => e.name === v);
    return (named.find((e) => e.tabIndexOrder >= 0) ?? named[0])?.id ?? -1;
  };
}

export interface VisionCall {
  result: VisionResult;
  raw: ChatResponse;
  model: string;
}

export async function askVision(
  client: ChatClient,
  cap: PageCapture,
  opts: { key: string; thinking?: boolean } = { key: "vision" },
): Promise<VisionCall> {
  const resolve = resolver(cap);
  const raw = await client.chat(
    {
      model: MODELS.vision,
      temperature: 0.2,
      max_tokens: 3000,
      response_format: { type: "json_schema", json_schema: { name: "sightline_claims", schema: VISION_SCHEMA } },
      chat_template_kwargs: { enable_thinking: opts.thinking ?? false },
      messages: [
        { role: "system", content: VISION_SYSTEM },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: cap.marked } },
            {
              type: "text",
              text: `Page: ${cap.title || cap.url}\nViewport ${cap.viewport.width}px wide; screenshot covers the top ${cap.pageHeight}px.\nMarks:\n${elementTable(cap.elements)}`,
            },
          ],
        },
      ],
    },
    { key: opts.key, resolve },
  );
  return { result: parseVision(raw.content), raw, model: MODELS.vision };
}

/** Defensive parse: anything malformed is dropped here, not trusted later. */
export function parseVision(text: string): VisionResult {
  let j: { claims?: unknown; visual_order?: unknown };
  try {
    j = JSON.parse(extractJson(text));
  } catch {
    return { claims: [], visual_order: [] };
  }
  const claims: VisionClaim[] = [];
  if (Array.isArray(j.claims)) {
    for (const c of j.claims as Record<string, unknown>[]) {
      if (!c || typeof c !== "object") continue;
      if (!CLAIM_TYPES.includes(c.type as never)) continue;
      const el = c.element === null || c.element === "" ? NaN : Number(c.element);
      if (!Number.isInteger(el)) continue;
      claims.push({
        type: c.type as VisionClaim["type"],
        element: el,
        evidence: String(c.evidence ?? "").slice(0, 300),
        suggested_label: c.suggested_label ? String(c.suggested_label).slice(0, 80) : undefined,
        visible_text: c.visible_text ? String(c.visible_text).slice(0, 300) : undefined,
        description: c.description ? String(c.description).slice(0, 300) : undefined,
        confidence: Math.max(0, Math.min(1, Number(c.confidence) || 0)),
      });
    }
  }
  const visual_order = Array.isArray(j.visual_order)
    ? (j.visual_order as unknown[]).filter((v) => v !== null && v !== "").map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  return { claims, visual_order };
}
