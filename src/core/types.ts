// Shared types for the Sightline audit pipeline.

export type Rect = { x: number; y: number; w: number; h: number };

/** One element the collector found on the rendered page. */
export interface ElementFact {
  /** Mark id shown to the vision model (1-based, stable for a given DOM). */
  id: number;
  kind: "control" | "link" | "image" | "text" | "swatch";
  tag: string;
  role: string;
  /** Computed accessible name (approximation of the accname spec). */
  name: string;
  /** Visible text inside the element, trimmed to 160 chars. */
  text: string;
  rect: Rect;
  /** Tight box around the element's text, used for pixel contrast. */
  textRect?: Rect;
  /** outerHTML trimmed to 400 chars, used for patches only. */
  html: string;
  /** CSS selector that finds this element again. */
  selector: string;
  href?: string;
  /** Text around a link in its paragraph, list item or table cell (2.4.4 link context). */
  context?: string;
  alt?: string | null;
  /** True when the element is hidden from assistive tech (alt="", aria-hidden, role=presentation). */
  atHidden?: boolean;
  /** Image painted with CSS background-image. */
  cssBackground?: boolean;
  /** Tab sequence position (0-based) or -1 if not focusable. */
  tabIndexOrder: number;
  tabindexAttr?: number | null;
  fg?: string; // computed text colour, rgb(a)
  bg?: string; // resolved solid background behind the element, if any
  bgKind?: "solid" | "image" | "unknown";
  borderColor?: string;
  fontSizePx?: number;
  fontWeight?: number;
  /** Ground-truth label from data-gt (test fixtures only; never sent to a model). */
  gt?: string;
}

export interface PixelContrast {
  id: number;
  /** Worst-case (10th percentile) ratio of text colour against the pixels behind it. */
  p10: number;
  median: number;
  samples: number;
}

export interface PageCapture {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  pageHeight: number;
  elements: ElementFact[];
  /** Clean screenshot, JPEG data URL (for display). */
  screenshot: string;
  /** Screenshot with numbered marks, JPEG data URL (sent to the vision model). */
  marked: string;
  pixel: PixelContrast[];
  renderMs: number;
}

export const CLAIM_TYPES = [
  "unnamed_control",
  "low_contrast",
  "image_of_text",
  "meaningful_image_hidden",
  "color_only",
  "ambiguous_link",
  "reading_order",
] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

/** What the vision model says it saw. Unverified until verify() accepts it. */
export interface VisionClaim {
  type: ClaimType;
  element: number;
  evidence: string;
  /** For unnamed_control / ambiguous_link: the label the element should have. */
  suggested_label?: string;
  /** For image_of_text: the words visible in the image. */
  visible_text?: string;
  /** For meaningful_image_hidden: what the image conveys. */
  description?: string;
  confidence: number;
}

export interface VisionResult {
  claims: VisionClaim[];
  /** Mark ids of focusable elements in the order a sighted reader meets them. */
  visual_order: number[];
}

export type Source = "vision" | "dom" | "pixels" | "geometry";

export interface Finding {
  id: string;
  type: ClaimType;
  criterion: string; // e.g. "1.4.3"
  criterionName: string;
  criterionUrl: string;
  level: "A" | "AA" | "AAA";
  severity: number; // 0..100, higher first
  element: number;
  selector: string;
  title: string;
  detail: string;
  measured?: string; // e.g. "2.1:1 (needs 4.5:1)"
  sources: Source[];
  suggestion?: string;
  crop?: string; // JPEG data URL
  rect: Rect;
  patch?: { before: string; after: string; note: string; by: "model" | "template" };
  gt?: string;
}

export interface Rejected {
  claim: VisionClaim;
  reason: string;
}

export interface Usage {
  model: string;
  role: "vision" | "patch";
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  costUsd: number;
  ms: number;
}

export interface AuditResult {
  version: 1;
  url: string;
  title: string;
  createdAt: string;
  mode: "live" | "example";
  /** How the model responses were produced: a real Token Factory call, a replayed recording, or no model (measured checks only). */
  modelSource: "token-factory" | "recording" | "none";
  /** Why the vision model did not run, when it did not. */
  visionOff?: "no_key" | "budget" | "error";
  screenshot: string;
  viewport: { width: number; height: number };
  pageHeight: number;
  findings: Finding[];
  rejected: Rejected[];
  usage: Usage[];
  totals: { costUsd: number; promptTokens: number; completionTokens: number; ms: number };
  stats: { elements: number; claims: number; verifiedClaims: number; measuredOnly: number };
}
