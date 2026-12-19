// Cloudflare Browser Rendering adapter (@cloudflare/puppeteer).
import puppeteer, { type Browser } from "@cloudflare/puppeteer";
import type { BrowserLike, PageLike } from "../core/capture";

export async function launchCloudflare(binding: Fetcher): Promise<BrowserLike> {
  const browser: Browser = await puppeteer.launch(binding as never);
  return {
    async newPage(viewport) {
      const page = await browser.newPage();
      await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
      const p: PageLike = {
        async goto(url) {
          await page.goto(url, { waitUntil: "networkidle2", timeout: 20_000 });
          await page.evaluate("document.fonts.ready").catch(() => {});
        },
        async run<T>(src: string, arg: unknown) {
          return (await page.evaluate(`(${src})(${JSON.stringify(arg)})`)) as T;
        },
        async screenshot(height) {
          const b64 = await page.screenshot({
            type: "png",
            encoding: "base64",
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: viewport.width, height },
          });
          return b64 as string;
        },
      };
      return p;
    },
    close: () => browser.close(),
  };
}
