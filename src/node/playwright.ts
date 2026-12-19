// Playwright adapter for local runs, tests and example generation.
import { chromium, type Browser } from "playwright-core";
import type { BrowserLike, PageLike } from "../core/capture";

export async function launchPlaywright(): Promise<BrowserLike> {
  const browser: Browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  return {
    async newPage(viewport) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
      const p: PageLike = {
        async goto(url) {
          await page.goto(url, { waitUntil: "networkidle", timeout: 20_000 });
          await page.evaluate(() => document.fonts.ready).catch(() => {});
        },
        async run<T>(src: string, arg: unknown) {
          return page.evaluate(`(${src})(${JSON.stringify(arg)})`) as Promise<T>;
        },
        async screenshot(height) {
          const buf = await page.screenshot({ type: "png", fullPage: true, clip: { x: 0, y: 0, width: viewport.width, height } });
          return buf.toString("base64");
        },
      };
      return p;
    },
    close: () => browser.close(),
  };
}
