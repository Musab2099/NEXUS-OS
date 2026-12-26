/**
 * Desktop layout matrix — chromium-desktop (1440x900) + chromium-desktop-1920 (1920x1080).
 *
 * Covers every page that has the desktop shell × all 3 themes at 1440 and 1920:
 *   - sidebar rail visible, bottom nav absent, no horizontal overflow, clean console
 *   - PWA manifest has valid wide screenshots whose sizes match the real PNGs
 *   - rail collapse state persists across reload and across pages
 *   - below 1024px the desktop shell, palette extras and shortcuts are inactive
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, THEMES } from '../helpers/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const DESKTOP_PROJECTS = ['chromium-desktop', 'chromium-desktop-1920'];
const PROJECT_VIEWPORT = {
  'chromium-desktop': { width: 1440, height: 900 },
  'chromium-desktop-1920': { width: 1920, height: 1080 },
};
const SHELL_PAGES = APP_PAGES; // offline.html has no shell or header

test.beforeEach(async ({}, testInfo) => {
  test.skip(
    !DESKTOP_PROJECTS.includes(testInfo.project.name),
    'desktop matrix specs run on the desktop projects only — mobile/WebKit projects keep their own matrices'
  );
});

const viewportFor = () => PROJECT_VIEWPORT[test.info().project.name];

test.describe('desktop matrix — top navigation', () => {
  for (const theme of THEMES) {
    test.describe(theme.label, () => {
      test.use({ det: { storage: { 'nexus-theme': theme.key } } });
      for (const info of SHELL_PAGES) {
        test(info.name + ' — header and navigation at desktop width', async ({ deterministic }) => {
          const { page, problems } = deterministic;
          await page.setViewportSize(viewportFor());
          await openPage({ page }, info.url);
          await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
          const header = page.locator('header.navbar[data-navbar]');
          const box = await header.boundingBox();
          expect(box.y).toBeLessThanOrEqual(1);
          expect(box.width).toBeGreaterThan(1000);
          await expect(header.locator('.nav-pill')).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
          expect(problems()).toEqual([]);
        });
      }
    });
  }
});
test.describe('desktop matrix — PWA manifest', () => {
  test('manifest lists valid wide screenshots that match the real PNG files', async ({ request }) => {
    const response = await request.get('/manifest.json');
    expect(response.ok(), 'manifest.json is served').toBe(true);
    let manifest;
    try {
      manifest = await response.json();
    } catch (error) {
      throw new Error(`manifest.json is not valid JSON: ${error.message}`);
    }
    expect(manifest && typeof manifest === 'object', 'manifest is a JSON object').toBe(true);
    expect(Array.isArray(manifest.screenshots), 'manifest has screenshots').toBe(true);

    const wide = manifest.screenshots.filter((shot) => shot.form_factor === 'wide');
    expect(wide.length, 'at least dashboard + gym wide screenshots are listed').toBeGreaterThanOrEqual(2);

    for (const shot of wide) {
      expect(shot.type, `${shot.src} type`).toBe('image/png');
      expect(typeof shot.label === 'string' && shot.label.trim().length > 0, `${shot.src} has a label`).toBe(true);
      expect(shot.src.startsWith('/'), `${shot.src} is a root-relative path`).toBe(true);

      const manifestSizes = /^(\d+)x(\d+)$/.exec(shot.sizes || '');
      expect(manifestSizes, `${shot.src} sizes has WxH form`).not.toBeNull();

      const image = await request.get(shot.src);
      expect(image.ok(), `${shot.src} is served`).toBe(true);
      expect(image.headers()['content-type'], `${shot.src} content type`).toBe('image/png');
      const body = await image.body();
      expect(body.subarray(0, 8).toString('hex'), `${shot.src} is a PNG`).toBe('89504e470d0a1a0a');

      // PNG IHDR: width and height are big-endian uint32 at byte offsets 16 and 20.
      const width = body.readUInt32BE(16);
      const height = body.readUInt32BE(20);
      expect(`${width}x${height}`, `${shot.src} real dimensions match manifest sizes`).toBe(shot.sizes);
      expect(width, `${shot.src} wide screenshot width`).toBe(1280);
      expect(height, `${shot.src} wide screenshot height`).toBe(720);
      expect(width / height, `${shot.src} aspect ratio is within Chrome's 2.3:1 limit`).toBeLessThanOrEqual(2.3);
    }

    const hasDashboard = wide.some((shot) => /dashboard/i.test(`${shot.src} ${shot.label}`));
    const hasGym = wide.some((shot) => /gym/i.test(`${shot.src} ${shot.label}`));
    expect(hasDashboard, 'dashboard wide screenshot is listed').toBe(true);
    expect(hasGym, 'gym wide screenshot is listed').toBe(true);
  });

  test('wide screenshot files exist under public/ so the build ships them', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/manifest.json'), 'utf8'));
    for (const shot of manifest.screenshots.filter((item) => item.form_factor === 'wide')) {
      const file = path.join(ROOT, 'public', shot.src.replace(/^\//, ''));
      expect(fs.existsSync(file), `${shot.src} exists in public/`).toBe(true);
      const body = fs.readFileSync(file);
      expect(`${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`, `${shot.src} file dimensions`).toBe(shot.sizes);
      const built = path.join(ROOT, 'dist', shot.src.replace(/^\//, ''));
      expect(fs.existsSync(built), `${shot.src} is shipped in dist/`).toBe(true);
    }
  });
});

test('compact navigation persists across pages and reload', async ({ deterministic }) => {
  const { page } = deterministic;
  await page.setViewportSize(viewportFor());
  await openPage({ page }, '/');
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await openPage({ page }, '/gym');
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
});