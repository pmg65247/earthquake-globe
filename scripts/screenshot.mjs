#!/usr/bin/env node
// Regenerates screenshot.png with a headless browser.
//
// Requirements (development only):
//   npm install
//   npx playwright install chromium
//
// Usage:
//   npm start                      # in one terminal, serves http://localhost:8080
//   node scripts/screenshot.mjs    # in another terminal
//
// Optional: --url http://localhost:8080 --out screenshot.png

import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const url = arg('url', 'http://localhost:8080/');
const out = path.resolve(ROOT, arg('out', 'screenshot.png'));

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[console.error]', msg.text());
  });

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.earthquakeGlobe && window.earthquakeGlobe.isReady(), null, { timeout: 60_000 });
  // Let the optional live refresh settle, then show the whole year.
  await page
    .waitForFunction(
      () => window.earthquakeGlobe.state.liveBusy === false && window.earthquakeGlobe.state.source !== 'refreshing',
      null,
      { timeout: 90_000 }
    )
    .catch(() => {});
  await page.waitForTimeout(800);
  await page.evaluate(() => window.earthquakeGlobe.setDay(365));
  await page.waitForTimeout(500);

  // Stop the spin and find the largest quake that is on the visible side.
  const spot = await page.evaluate(() => {
    const g = window.earthquakeGlobe.globe;
    g.autoSpin = false;
    const W = innerWidth;
    const H = innerHeight;
    let best = null;
    for (let y = Math.round(H * 0.16); y < H * 0.8; y += 8) {
      for (let x = Math.round(W * 0.3); x < W * 0.72; x += 8) {
        const hit = g.pick(x, y);
        if (hit && (!best || hit.event.mag > best.mag)) {
          best = { x, y, mag: hit.event.mag, place: hit.event.place };
        }
      }
    }
    return best;
  });

  if (!spot) throw new Error('No quake was visible on the globe; try again after the page has loaded.');
  await page.mouse.move(spot.x, spot.y);
  await page.waitForTimeout(600);
  console.log(`Hovering M${spot.mag} ${spot.place} at ${spot.x},${spot.y}`);

  await page.screenshot({ path: out });
  console.log(`Saved ${out}`);
} finally {
  await browser.close();
}
