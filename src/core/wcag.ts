import type { ClaimType } from "./types";

export interface Criterion {
  id: string;
  name: string;
  level: "A" | "AA" | "AAA";
  /** Base impact 0..100: how badly a failure blocks people. */
  impact: number;
  url: string;
}

const u = (slug: string) => `https://www.w3.org/WAI/WCAG22/Understanding/${slug}.html`;

export const CRITERIA: Record<ClaimType, Criterion> = {
  unnamed_control: { id: "4.1.2", name: "Name, Role, Value", level: "A", impact: 90, url: u("name-role-value") },
  low_contrast: { id: "1.4.3", name: "Contrast (Minimum)", level: "AA", impact: 70, url: u("contrast-minimum") },
  image_of_text: { id: "1.1.1", name: "Non-text Content (image of text)", level: "A", impact: 80, url: u("non-text-content") },
  meaningful_image_hidden: { id: "1.1.1", name: "Non-text Content", level: "A", impact: 75, url: u("non-text-content") },
  color_only: { id: "1.4.1", name: "Use of Color", level: "A", impact: 65, url: u("use-of-color") },
  ambiguous_link: { id: "2.4.4", name: "Link Purpose (In Context)", level: "A", impact: 50, url: u("link-purpose-in-context") },
  reading_order: { id: "2.4.3", name: "Focus Order", level: "A", impact: 60, url: u("focus-order") },
};

/** Generic link text with surrounding context passes 2.4.4 but fails 2.4.9 (AAA). */
export const LINK_ONLY: Criterion = { id: "2.4.9", name: "Link Purpose (Link Only)", level: "AAA", impact: 35, url: u("link-purpose-link-only") };

export const TITLES: Record<ClaimType, string> = {
  unnamed_control: "Control has no accessible name",
  low_contrast: "Text is hard to read against what is behind it",
  image_of_text: "Image contains text that screen readers never hear",
  meaningful_image_hidden: "Informative image has no usable text alternative",
  color_only: "Meaning is carried by colour alone",
  ambiguous_link: "Link text does not say where it goes",
  reading_order: "Keyboard order does not match the visual order",
};
