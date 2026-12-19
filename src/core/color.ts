// WCAG 2.x relative luminance and contrast ratio.

export type RGBA = [number, number, number, number];

export function parseColor(s: string | undefined | null): RGBA | null {
  if (!s) return null;
  const m = s.match(/rgba?\(([^)]+)\)/i);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
}

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};

export function luminance([r, g, b]: RGBA | [number, number, number]): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: RGBA | [number, number, number], b: RGBA | [number, number, number]): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Composite a translucent foreground over an opaque background. */
export function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}

/** WCAG large text: >= 24px, or >= 18.66px (14pt) and bold. */
export function isLargeText(px = 16, weight = 400): boolean {
  return px >= 24 || (px >= 18.66 && weight >= 700);
}

export function requiredRatio(px?: number, weight?: number): number {
  return isLargeText(px, weight) ? 3 : 4.5;
}

export const round1 = (n: number) => Math.floor(n * 10) / 10;

/** Rough hue/saturation test: is this colour "chromatic" (not grey/black/white)? */
export function isChromatic(c: RGBA | null): boolean {
  if (!c || c[3] === 0) return false;
  const max = Math.max(c[0], c[1], c[2]);
  const min = Math.min(c[0], c[1], c[2]);
  return max - min > 40;
}

export function distance(a: RGBA, b: RGBA): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
