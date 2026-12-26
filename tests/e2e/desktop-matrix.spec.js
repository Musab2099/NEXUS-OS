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
              collapsed: html.classList.contains('nx-rail-collapsed'),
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
          if (state.collapsed) expect(state.header.width, 'compact rail width').toBeLessThanOrEqual(120);
          else expect(state.header.width, 'expanded rail width').toBeGreaterThanOrEqual(200);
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
    await page.addInitScript(() => { if (!sessionStorage.getItem('rail-test-seeded')) { localStorage.setItem('nexus_desktop_rail', 'expanded'); sessionStorage.setItem('rail-test-seeded', '1'); } });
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

test.describe('desktop matrix — live-workout rail', () => {
  test('live-workout rail is styled with icons, labels, theme button, sync status and active state', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await page.setViewportSize(viewportFor());
    await openPage({ page }, '/live-workout.html');

    const state = await page.evaluate(() => {
      const header = document.querySelector('header.navbar[data-navbar]');
      const links = [...document.querySelectorAll('.nav-pill .nav-link')];
      const firstLink = links[0] || null;
      const firstLinkStyle = firstLink ? getComputedStyle(firstLink) : null;
      const firstIcon = firstLink ? firstLink.querySelector('.nx-nav-ico') : null;
      const firstIconStyle = firstIcon ? getComputedStyle(firstIcon) : null;
      const logo = header ? header.querySelector('.logo') : null;
      const logoStyle = logo ? getComputedStyle(logo) : null;
      const logoIcon = header ? header.querySelector('.logo-icon') : null;
      const toggle = header ? header.querySelector('.theme-toggle') : null;
      const toggleStyle = toggle ? getComputedStyle(toggle) : null;
      const syncChip = header ? header.querySelector('.nx-sync-chip') : null;
      const active = header ? header.querySelector('.nav-pill .nav-link.active, .nav-pill .nav-link.is-active') : null;
      const activeStyle = active ? getComputedStyle(active) : null;
      const hr = header ? header.getBoundingClientRect() : null;
      return {
        desktopClass: document.documentElement.classList.contains('nx-desktop-shell'),
        headerPosition: header ? getComputedStyle(header).position : null,
        headerWidth: hr ? hr.width : 0,
        linkCount: links.length,
        linkDisplay: firstLinkStyle ? firstLinkStyle.display : null,
        linkDecoration: firstLinkStyle ? firstLinkStyle.textDecorationLine : null,
        iconCount: document.querySelectorAll('.nav-pill .nx-nav-ico').length,
        iconWidth: firstIcon ? firstIcon.getBoundingClientRect().width : 0,
        iconFill: firstIconStyle ? firstIconStyle.fill : null,
        iconStroke: firstIconStyle ? firstIconStyle.stroke : null,
        labels: [...document.querySelectorAll('.nav-pill .nav-group-label')].map((el) => el.textContent.trim()).filter(Boolean),
        logoDecoration: logoStyle ? logoStyle.textDecorationLine : null,
        logoIconWidth: logoIcon ? logoIcon.getBoundingClientRect().width : 0,
        logoIconMask: logoIcon ? (getComputedStyle(logoIcon).maskImage || getComputedStyle(logoIcon).webkitMaskImage) : null,
        themeButtonText: toggle ? toggle.textContent.trim() : null,
        themeButtonDisplay: toggleStyle ? toggleStyle.display : null,
        themeButtonBorder: toggleStyle ? toggleStyle.borderTopWidth : null,
        themeButtonBg: toggleStyle ? toggleStyle.backgroundColor : null,
        syncChipVisible: !!(syncChip && syncChip.getBoundingClientRect().width > 0),
        syncChipText: syncChip ? syncChip.textContent.trim() : null,
        activeText: active ? active.textContent.trim() : null,
        activeBg: activeStyle ? activeStyle.backgroundColor : null,
        activeShadow: activeStyle ? activeStyle.boxShadow : null,
      };
    });

    expect(state.desktopClass, 'desktop shell is active').toBe(true);
    expect(state.headerPosition, 'live-workout header becomes the fixed rail').toBe('fixed');
    expect(state.headerWidth, 'compact rail width').toBeLessThanOrEqual(120);
    expect(state.linkCount, 'all navigation links are present').toBe(7);
    expect(state.linkDisplay, 'nav links use the rail flex layout').toBe('flex');
    expect(state.linkDecoration, 'nav links have no underline').toBe('none');
    expect(state.iconCount, 'every nav link has an icon').toBe(7);
    expect(state.iconWidth, 'nav icons have a rendered width').toBeGreaterThanOrEqual(18);
    expect(state.iconFill, 'nav icons are outline icons').toBe('none');
    expect(state.iconStroke, 'nav icons have a stroke color').not.toBe('none');
    expect(state.labels, 'nav groups carry their labels').toEqual(['Overview', 'Track', 'Mind']);
    expect(state.logoDecoration, 'logo text has no underline').toBe('none');
    expect(state.logoIconWidth, 'logo mark renders at the shared size').toBeGreaterThanOrEqual(28);
    expect(state.logoIconMask, 'logo mark uses the shared mask').toContain('logo-mark');
    expect(state.themeButtonText, 'theme button has its label').toBe('THEME');
    expect(state.themeButtonDisplay, 'theme button is styled as a control').not.toBe('inline');
    expect(state.themeButtonBorder, 'theme button has a border').toBe('1px');
    expect(state.themeButtonBg, 'theme button has a surface').not.toBe('rgba(0, 0, 0, 0)');
    expect(state.syncChipVisible, 'sync status is visible in the rail').toBe(true);
    expect(state.syncChipText, 'sync status has text').toMatch(/^Sync:/);
    expect(state.activeText, 'active route is marked').toBe('Home');
    expect(state.activeBg, 'active route has an accent fill').not.toBe('rgba(0, 0, 0, 0)');
    expect(state.activeShadow, 'active route has the rail accent bar').not.toBe('none');

    // The theme menu drives the page's own theme runtime without loading theme.js.
    const themeCases = [
      { option: 'midnight', liveTheme: 'midnight', stored: 'midnight' },
      { option: 'arctic-white', liveTheme: 'arctic', stored: 'arctic-white' },
      { option: 'lock-in', liveTheme: 'lock-in', stored: 'lock-in' },
    ];
    for (const themeCase of themeCases) {
      await page.locator('.navbar [data-theme-button]').click();
      await expect(page.locator('.navbar [data-theme-menu]')).toBeVisible();
      await page.locator(`[data-theme-option="${themeCase.option}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', themeCase.liveTheme);
      expect(await page.evaluate(() => localStorage.getItem('nexus-theme')), `nexus-theme stores ${themeCase.stored}`).toBe(themeCase.stored);

      const themedRail = await page.evaluate(() => {
        const header = document.querySelector('header.navbar[data-navbar]');
        const link = header && header.querySelector('.nav-pill .nav-link');
        const ico = link && link.querySelector('.nx-nav-ico');
        const toggle = header && header.querySelector('.theme-toggle');
        const sync = header && header.querySelector('.nx-sync-chip');
        const lcs = link ? getComputedStyle(link) : null;
        const ics = ico ? getComputedStyle(ico) : null;
        const tcs = toggle ? getComputedStyle(toggle) : null;
        return {
          headerPosition: header ? getComputedStyle(header).position : null,
          linkDisplay: lcs ? lcs.display : null,
          linkDecoration: lcs ? lcs.textDecorationLine : null,
          iconWidth: ico ? ico.getBoundingClientRect().width : 0,
          iconStroke: ics ? ics.stroke : null,
          toggleBorder: tcs ? tcs.borderTopWidth : null,
          toggleBg: tcs ? tcs.backgroundColor : null,
          syncVisible: !!(sync && sync.getBoundingClientRect().width > 0),
        };
      });
      expect(themedRail.headerPosition, 'rail stays fixed in ' + themeCase.option).toBe('fixed');
      expect(themedRail.linkDisplay, 'nav links keep the rail layout in ' + themeCase.option).toBe('flex');
      expect(themedRail.linkDecoration, 'nav links stay unlined in ' + themeCase.option).toBe('none');
      expect(themedRail.iconWidth, 'nav icons render in ' + themeCase.option).toBeGreaterThanOrEqual(18);
      expect(themedRail.iconStroke, 'nav icons keep their stroke in ' + themeCase.option).not.toBe('none');
      expect(themedRail.toggleBorder, 'theme button keeps its border in ' + themeCase.option).toBe('1px');
      expect(themedRail.toggleBg, 'theme button keeps its surface in ' + themeCase.option).not.toBe('rgba(0, 0, 0, 0)');
      expect(themedRail.syncVisible, 'sync status stays visible in ' + themeCase.option).toBe(true);

      // The chosen theme follows the user to other pages.
      await openPage({ page }, '/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', themeCase.stored);
      await openPage({ page }, '/gym');
      await expect(page.locator('html')).toHaveAttribute('data-theme', themeCase.stored);
      await openPage({ page }, '/live-workout.html');
      await expect(page.locator('html')).toHaveAttribute('data-theme', themeCase.liveTheme);
    }
    expect(problems(), 'no console errors/warnings on live-workout desktop').toEqual([]);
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
