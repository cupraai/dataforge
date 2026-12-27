import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");

const [baseUrl, sampleDir, folder10k] = process.argv.slice(2);
if (!baseUrl || !sampleDir || !folder10k) {
  console.error("Usage: node benchmark_ui.mjs <baseUrl> <sampleDir> <folder10k>");
  process.exit(2);
}

async function waitForGalleryReady(page) {
  await page.waitForSelector(".card, .gallery-list-row, [data-row-index]", {
    timeout: 60_000,
  });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function measureScroll(page, steps) {
  return page.evaluate(async (stepCount) => {
    const scroller =
      document.querySelector("main") ?? document.scrollingElement ?? document.documentElement;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (maxScroll === 0) {
      return {
        scroll_max_px: 0,
        scroll_steps: stepCount,
        scroll_total_ms: 0,
        scroll_avg_frame_ms: 0,
        scroll_p95_frame_ms: 0,
        scroll_max_frame_ms: 0,
      };
    }

    const deltas = [];
    const started = performance.now();
    let prev = started;
    for (let i = 1; i <= stepCount; i++) {
      const fraction = i <= stepCount / 2 ? i / (stepCount / 2) : (stepCount - i) / (stepCount / 2);
      scroller.scrollTop = Math.round(maxScroll * fraction);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - prev);
      prev = now;
    }
    const total = performance.now() - started;
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    const avg = deltas.reduce((sum, value) => sum + value, 0) / deltas.length;
    return {
      scroll_max_px: Math.round(maxScroll),
      scroll_steps: stepCount,
      scroll_total_ms: Number(total.toFixed(1)),
      scroll_avg_frame_ms: Number(avg.toFixed(1)),
      scroll_p95_frame_ms: Number(sorted[p95Index].toFixed(1)),
      scroll_max_frame_ms: Number(sorted[sorted.length - 1].toFixed(1)),
    };
  }, steps);
}

async function benchmarkFolder(browser, folderPath, scrollSteps) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const url = `${baseUrl}/?path=${encodeURIComponent(folderPath)}`;

  const coldStart = performance.now();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitForGalleryReady(page);
  const uiOpenColdMs = Number((performance.now() - coldStart).toFixed(1));

  const warmStart = performance.now();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForGalleryReady(page);
  const uiOpenWarmMs = Number((performance.now() - warmStart).toFixed(1));

  const scroll = await measureScroll(page, scrollSteps);
  await context.close();

  return {
    ui_open_cold_ms: uiOpenColdMs,
    ui_open_warm_ms: uiOpenWarmMs,
    ...scroll,
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const sampleStats = await benchmarkFolder(browser, sampleDir, 10);
  const bigStats = await benchmarkFolder(browser, folder10k, 20);
  process.stdout.write(
    JSON.stringify({ sample_media: sampleStats, generated_10k: bigStats }) + "\n",
  );
} finally {
  await browser.close();
}
