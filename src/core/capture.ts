import { ANALYZE_SRC, COLLECT_SRC } from "./inpage";
import type { ElementFact, PageCapture } from "./types";

/** The few browser operations Sightline needs. Implemented for Cloudflare Browser Rendering and Playwright. */
export interface PageLike {
  goto(url: string): Promise<void>;
  /** Evaluate `(${fnSrc})(arg)` in the page and return its JSON result. */
  run<T>(fnSrc: string, arg: unknown): Promise<T>;
  /** Base64 PNG of the page from the top, `height` CSS px tall (beyond the viewport). */
  screenshot(height: number): Promise<string>;
}
export interface BrowserLike {
  newPage(viewport: { width: number; height: number }): Promise<PageLike>;
  close(): Promise<void>;
}

export const VIEWPORT = { width: 1280, height: 800 };
export const MAX_HEIGHT = 2400;

/** Render, collect DOM facts, screenshot, measure pixel contrast, draw marks. */
export async function capture(browser: BrowserLike, url: string): Promise<PageCapture> {
  const t0 = Date.now();
  const page = await browser.newPage(VIEWPORT);
  await page.goto(url);
  const dom = await page.run<{ title: string; pageHeight: number; elements: ElementFact[] }>(COLLECT_SRC, { max: 160 });
  const height = Math.min(dom.pageHeight, MAX_HEIGHT);
  const png = await page.screenshot(height);
  const elements = dom.elements.filter((e) => e.rect.y < height);

  // Measure text whose background is not a single known colour.
  const measure = elements
    .filter((e) => (e.kind === "text" || e.kind === "link" || e.kind === "control") && e.bgKind !== "solid" && e.text)
    .map((e) => e.id);

  const work = await browser.newPage({ width: 400, height: 300 });
  const a = await work.run<{ clean: string; marked: string; pixel: PageCapture["pixel"] }>(ANALYZE_SRC, {
    png,
    dpr: 1,
    elements: elements.map((e) => ({ id: e.id, rect: e.rect, textRect: e.textRect, fg: e.fg, kind: e.kind })),
    measure,
  });
  return {
    url,
    title: dom.title,
    viewport: VIEWPORT,
    pageHeight: height,
    elements,
    screenshot: a.clean,
    marked: a.marked,
    pixel: a.pixel,
    renderMs: Date.now() - t0,
  };
}
