/**
 * Capture the PWA manifest wide screenshots from the real built app.
 *
 * Usage (from the repo root):
 *   npm run build
 *   node tests/scripts/capture-manifest-screenshots.mjs
 *
 * Output: public/screenshot-dashboard-wide.png and public/screenshot-gym-wide.png
 * Both are 1280x720 PNG (16:9, within Chrome's 2.3:1 limit), nexus-dark.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { INTER_FONTFACE_CSS, FREEZE_CSS } from '../helpers/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PORT = Number(process.env.CAPTURE_PORT) || 3125;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const SHOTS = [
  { route: '/', file: path.join(ROOT, 'public/screenshot-dashboard-wide.png') },
  { route: '/gym', file: path.join(ROOT, 'public/screenshot-gym-wide.png') },
];

async function waitForServer(url, attempts = 50) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      // Server still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Static server did not start at ${url}`);
}

const server = spawn(process.execPath, [path.join(ROOT, 'tests/server.cjs')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore',
});

let browser;
try {
  await waitForServer(BASE_URL + '/');
  browser = await chromium.launch();

  for (const shot of SHOTS) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('nexus-theme', 'nexus-dark');
      localStorage.setItem('nexus_lock_in_migration_v1', '1');
      localStorage.setItem('nexus_desktop_rail', 'expanded');
    });
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ contentType: 'text/css', body: INTER_FONTFACE_CSS })
    );
    await page.route('https://fonts.gstatic.com/**', (route) => route.fulfill({ contentType: 'font/woff2', body: '' }));

    await page.goto(BASE_URL + shot.route, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.addStyleTag({ content: FREEZE_CSS });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.all(
        document.getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => undefined))
      );
    });
    await page.screenshot({ path: shot.file, type: 'png' });
    console.log(`✓ ${shot.route} → ${path.relative(ROOT, shot.file)} (1280x720)`);
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  server.kill();
}
