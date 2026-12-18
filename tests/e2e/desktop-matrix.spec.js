/**
 * Desktop layout matrix — chromium-desktop (1440x900) + chromium-desktop-1920 (1920x1080).
 *
 * Covers every page that has the desktop shell × all 4 themes at 1440 and 1920:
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

test.describe('desktop matrix — shell on every page theme and width', () => {
  for (const theme of THEMES) {
    test.describe(`theme: ${theme.label}`, () => {
      test.use({ det: { storage: { 'nexus-theme': theme.key } } });

      for (const pageInfo of SHELL_PAGES) {
        test(`${pageInfo.name} — rail visible, no bottom nav, no overflow (${theme.key})`, async ({ deterministic }) => {
          const { page, problems } = deterministic;
          const viewport = viewportFor();
          await page.setViewportSize(viewport);
          await openPage({ page }, pageInfo.url);

          const state = await page.evaluate(() => {
            const html = document.documentElement;
            const header = document.querySelector('header.navbar[data-navbar]');
            const nav = header ? header.querySelector('.nav-pill') : null;
            const toggle = header ? header.querySelector('.nx-rail-toggle') : null;
            const hr = header ? header.getBoundingClientRect() : null;
            const nr = nav ? nav.getBoundingClientRect() : null;
            const fixedBottomNavs = [...document.querySelectorAll('nav')].filter((el) => {
              const cs = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return (cs.position === 'fixed' || cs.position === 'sticky') && r.bottom >= window.innerHeight - 2;
            }).length;
            return {
              desktopClass: html.classList.contains('nx-desktop-shell'),
              shellActive: !!(window.NexusDesktopShell && window.NexusDesktopShell.isActive?.()),
              header: hr ? {
                x: hr.x, y: hr.y, width: hr.width, height: hr.height,
                position: getComputedStyle(header).position,
                visible: hr.width > 0 && hr.height > 0 && getComputedStyle(header).visibility !== 'hidden',
              } : null,
              toggleVisible: !!(toggle && toggle.getBoundingClientRect().width > 0 && getComputedStyle(toggle).display !== 'none'),
              nav: nr ? { width: nr.width, height: nr.height, visible: nr.width > 0 && nr.height > 0 } : null,
              fixedBottomNavs,
              overflowX: Math.max(
                html.scrollWidth - html.clientWidth,
                document.body.scrollWidth - document.body.clientWidth
              ),
              viewport: { width: window.innerWidth, height: window.innerHeight },
            };
          });

          expect(state.desktopClass, 'desktop shell class is set').toBe(true);
          expect(state.shellActive, 'NexusDesktopShell reports active').toBe(true);
          expect(state.header, 'shared header exists').not.toBeNull();
          expect(state.header.visible, 'sidebar rail is visible').toBe(true);
          expect(state.header.position, 'sidebar rail is fixed').toBe('fixed');
          expect(state.header.x, 'sidebar rail starts at the left edge').toBeLessThanOrEqual(1);
          expect(state.header.width, 'sidebar rail has a rail width').toBeGreaterThanOrEqual(200);
          expect(Math.abs(state.header.height - state.viewport.height), 'sidebar rail spans the viewport height').toBeLessThanOrEqual(2);
          expect(state.toggleVisible, 'rail collapse toggle is visible').toBe(true);
          expect(state.nav, 'navigation list exists').not.toBeNull();
          expect(state.nav.visible, 'navigation list is visible').toBe(true);
          expect(state.fixedBottomNavs, 'no bottom navigation bar is present on desktop').toBe(0);
          expect(state.overflowX, `no horizontal overflow on ${pageInfo.name} (${theme.key}) at ${viewport.width}px`).toBeLessThanOrEqual(1);
          expect(problems(), `console errors/warnings on ${pageInfo.name} (${theme.key})`).toEqual([]);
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

test.describe('desktop matrix — rail persistence', () => {
  test('rail collapse state persists across reload and across pages', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.setViewportSize(viewportFor());
    await openPage({ page }, '/');
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
    await expect(page.locator('html')).not.toHaveClass(/nx-rail-collapsed/);

    const toggle = page.locator('.nx-rail-toggle');
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.locator('html')).toHaveClass(/nx-rail-collapsed/);
    expect(await page.evaluate(() => localStorage.getItem('nexus_desktop_rail'))).toBe('collapsed');

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
    await expect(page.locator('html')).toHaveClass(/nx-rail-collapsed/);

    await openPage({ page }, '/gym');
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
    await expect(page.locator('html')).toHaveClass(/nx-rail-collapsed/);
    const railWidth = await page.locator('header.navbar[data-navbar]').evaluate((el) => el.getBoundingClientRect().width);
    expect(railWidth, 'collapsed rail is narrower than the expanded rail').toBeLessThanOrEqual(120);
  });
});

test.describe('desktop matrix — below 1024px', () => {
  test('at 1023x768 the shell, palette extras and shortcuts are inactive', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await page.setViewportSize({ width: 1023, height: 768 });
    await openPage({ page }, '/');

    const state = await page.evaluate(() => {
      const header = document.querySelector('header.navbar[data-navbar]');
      return {
        desktopClass: document.documentElement.classList.contains('nx-desktop-shell'),
        railToggle: document.querySelectorAll('.nx-rail-toggle').length,
        shellActive: !!(window.NexusDesktopShell && window.NexusDesktopShell.isActive?.()),
        keysActive: !!(window.NexusDesktopKeys && window.NexusDesktopKeys.isActive?.()),
        headerPosition: header ? getComputedStyle(header).position : null,
        bodyPaddingLeft: getComputedStyle(document.body).paddingLeft,
      };
    });
    expect(state.desktopClass, 'no desktop shell class below 1024px').toBe(false);
    expect(state.railToggle, 'no injected rail toggle below 1024px').toBe(0);
    expect(state.shellActive, 'NexusDesktopShell is inactive').toBe(false);
    expect(state.keysActive, 'NexusDesktopKeys is inactive').toBe(false);
    expect(state.headerPosition, 'header keeps its mobile sticky layout').not.toBe('fixed');
    expect(state.bodyPaddingLeft, 'no desktop rail padding is reserved').toBe('0px');

    // No desktop shortcuts fire.
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('Shift+Slash');
    await page.waitForTimeout(200);
    expect(new URL(page.url()).pathname, 'g shortcuts do not navigate below 1024px').toBe('/');
    await expect(page.locator('html')).not.toHaveClass(/nx-rail-collapsed/);
    await expect(page.locator('.nx-shortcuts-panel')).toHaveCount(0);

    // The existing mobile palette still opens, but no desktop quick actions are added.
    await page.keyboard.press('Control+k');
    await expect(page.locator('.nx-command-panel')).toBeVisible();
    const input = page.locator('.nx-command-search input');
    await expect(input).toBeFocused();
    await expect(page.locator('.nx-command-item')).toHaveCount(13);
    await input.fill('theme');
    await expect(page.locator('.nx-command-item')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.nx-command-panel')).toBeHidden();

    expect(problems(), 'no console errors/warnings below 1024px').toEqual([]);
  });
});
