// Records the live segment: the deployed app auditing the W3C BAD demo, 1920x1080 video.
// RUN ONLY AFTER `wrangler secret put NEBIUS_API_KEY` (status must say Live). Output: out/live.webm
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
const APP = process.env.APP ?? "https://sightline.lokesh-4ec.workers.dev";
const TARGET = process.env.TARGET ?? "https://www.w3.org/WAI/demos/bad/before/home.html";
mkdirSync("out", { recursive: true });
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: "out", size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
await page.goto(APP, { waitUntil: "networkidle" });
const status = await page.textContent("#status");
if (!/Live/.test(status ?? "")) throw new Error(`App is not live yet: ${status}`);
await page.waitForTimeout(1200);
await page.click("#url");
await page.keyboard.type(TARGET, { delay: 28 });
await page.waitForTimeout(400);
await page.click("#go");
await page.waitForSelector(".findings, .empty", { timeout: 90_000 });
await page.waitForTimeout(1500);
for (const i of [0, 1, 2]) { await page.click(`.pin[data-f="${i}"]`).catch(() => {}); await page.waitForTimeout(2200); }
await page.click(".rejected summary").catch(() => {});
await page.waitForTimeout(2500);
await ctx.close(); await browser.close();
console.log("saved video in out/");
