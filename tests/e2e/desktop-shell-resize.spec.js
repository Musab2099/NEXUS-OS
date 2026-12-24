/**
 * Desktop shell resize regression — chromium-desktop only.
 *
 * Every page that loads desktop-shell.js must:
 *   - remove the desktop shell state at 390px (root classes, rail state, toggle,
 *     fixed header and body padding) and show the mobile layout again
 *   - restore the desktop shell at 1440px after repeated 1440 -> 390 -> 1440 cycles
 *   - activate the shell when the page first loads at 390px and is then widened
 *   - keep one-time setup one-time: no duplicate listeners, rail toggle, nav
 *     elements, command palette or shortcut panels
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES } from '../helpers/index.js';

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const SHELL_PAGES = APP_PAGES; // all eight app pages load desktop-shell.js
const CYCLES = 3;
const MOBILE_TABBAR_PAGES = new Set([
  'dashboard', 'wellness', 'gym', 'calisthenics', 'grind', 'brain', 'facescan',
]);

test.beforeEach(async ({}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium-desktop',
    'desktop shell resize specs run on chromium-desktop only'
  );
});

async function installListenerCounter(page) {
  await page.addInitScript(() => {
    window.__nxListenerLog = { documentKeydown: 0, windowKeydown: 0, mediaChange: 0 };
    const original = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function patchedAddEventListener(type, listener, options) {
      try {
        if (type === 'keydown' && this === document) window.__nxListenerLog.documentKeydown += 1;
        else if (type === 'keydown' && this === window) window.__nxListenerLog.windowKeydown += 1;
        else if (type === 'change' && this && typeof this.media === 'string' && this.media.includes('1024px')) {
          window.__nxListenerLog.mediaChange += 1;
        }
      } catch (_) {}
      return original.call(this, type, listener, options);
    };
  });
}

async function settleFrames(page) {
  await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
}

async function readState(page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const header = document.querySelector('header.navbar[data-navbar]');
    const nav = header ? header.querySelector(':scope > .nav-pill') : null;
    const toggle = header ? header.querySelector('.nx-rail-toggle') : null;
    const headerRect = header ? header.getBoundingClientRect() : null;
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const toggleRect = toggle ? toggle.getBoundingClientRect() : null;
    const navStyle = nav ? getComputedStyle(nav) : null;
    const toggleStyle = toggle ? getComputedStyle(toggle) : null;
    const bodyStyle = getComputedStyle(document.body);
    const links = [...document.querySelectorAll('a.nav-link')];
    const hrefs = links.map((link) => link.getAttribute('href'));
    return {
      shellClass: html.classList.contains('nx-desktop-shell'),
      railCollapsed: html.classList.contains('nx-rail-collapsed'),
      railExpanded: html.classList.contains('nx-rail-expanded'),
      shellActive: !!(window.NexusDesktopShell && window.NexusDesktopShell.isActive && window.NexusDesktopShell.isActive()),
      initialized: !!(window.NexusDesktopShell && window.NexusDesktopShell.initialized && window.NexusDesktopShell.initialized()),
      headerPos: header ? getComputedStyle(header).position : null,
      headerWidth: headerRect ? headerRect.width : 0,
      headerHeight: headerRect ? headerRect.height : 0,
      bodyPaddingLeft: bodyStyle.paddingLeft,
      toggleCount: document.querySelectorAll('.nx-rail-toggle').length,
      toggleVisible: !!(toggle && toggleRect && toggleRect.width > 0 && toggleRect.height > 0
        && toggleStyle.display !== 'none' && toggleStyle.visibility !== 'hidden'),
      navDisplay: navStyle ? navStyle.display : null,
      navPosition: navStyle ? navStyle.position : null,
      navRect: navRect ? {
        width: navRect.width,
        height: navRect.height,
        bottom: navRect.bottom,
      } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      moreBackdropCount: document.querySelectorAll('.nx-more-backdrop').length,
      moreSheetCount: document.querySelectorAll('.nx-more-sheet').length,
      moreLinkCount: document.querySelectorAll('.nx-more-link').length,
      moreButtonVisible: [...document.querySelectorAll('[data-nav-more]')].some((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      }),
      navLinkCount: links.length,
      navUniqueHrefs: new Set(hrefs).size,
      paletteBackdropCount: document.querySelectorAll('.nx-command-backdrop').length,
      shortcutsBackdropCount: document.querySelectorAll('.nx-shortcuts-backdrop').length,
      listenerLog: window.__nxListenerLog ? { ...window.__nxListenerLog } : null,
    };
  });
}

function expectDesktopState(state, label) {
  expect(state.shellClass, `${label}: desktop shell class is set`).toBe(true);
  expect(state.shellActive, `${label}: NexusDesktopShell reports active`).toBe(true);
  expect(state.railCollapsed || state.railExpanded, `${label}: a rail state class is applied`).toBe(true);
  expect(state.headerPos, `${label}: header is the fixed rail`).toBe('fixed');
  expect(parseFloat(state.bodyPaddingLeft), `${label}: body reserves space for the rail`).toBeGreaterThan(0);
  expect(state.toggleCount, `${label}: exactly one rail toggle exists`).toBe(1);
  expect(state.toggleVisible, `${label}: rail toggle is visible`).toBe(true);
  expect(state.navDisplay, `${label}: navigation list is visible`).not.toBe('none');
  expect(state.navLinkCount, `${label}: no duplicate nav links`).toBe(state.navUniqueHrefs);
  expect(state.moreLinkCount, `${label}: mobile More links are unmounted`).toBe(0);
}

function expectMobileState(state, pageInfo) {
  expect(state.shellClass, `${pageInfo.name}: shell class is removed at 390px`).toBe(false);
  expect(state.shellActive, `${pageInfo.name}: NexusDesktopShell reports inactive at 390px`).toBe(false);
  expect(state.headerPos, `${pageInfo.name}: header returns to the mobile layout`).toBe('sticky');
  expect(state.bodyPaddingLeft, `${pageInfo.name}: no desktop rail padding remains`).toBe('0px');
  expect(state.railCollapsed, `${pageInfo.name}: collapsed rail class is removed`).toBe(false);
  expect(state.railExpanded, `${pageInfo.name}: expanded rail class is removed`).toBe(false);
  expect(state.toggleCount, `${pageInfo.name}: no rail toggle remains at 390px`).toBe(0);
  expect(state.navLinkCount, `${pageInfo.name}: no duplicate nav links at 390px`).toBe(state.navUniqueHrefs);

  if (MOBILE_TABBAR_PAGES.has(pageInfo.name)) {
    expect(state.navDisplay, `${pageInfo.name}: mobile tab bar is visible`).not.toBe('none');
    expect(state.navPosition, `${pageInfo.name}: mobile tab bar is fixed`).toBe('fixed');
    expect(state.navRect, `${pageInfo.name}: mobile tab bar has a box`).not.toBeNull();
    expect(Math.abs(state.navRect.bottom - state.viewport.height), `${pageInfo.name}: tab bar sits at the bottom`).toBeLessThanOrEqual(2);
    expect(state.navRect.width, `${pageInfo.name}: tab bar spans the viewport`).toBeGreaterThanOrEqual(state.viewport.width - 2);
    expect(state.navRect.height, `${pageInfo.name}: tab bar has its mobile height`).toBeGreaterThanOrEqual(48);
    expect(state.moreSheetCount, `${pageInfo.name}: exactly one More sheet exists`).toBe(1);
    expect(state.moreLinkCount, `${pageInfo.name}: More sheet has its five links`).toBe(5);
    expect(state.moreButtonVisible, `${pageInfo.name}: More button is visible`).toBe(true);
  } else {
    // live-workout has its own mobile header and no bottom tab bar.
    expect(state.headerWidth, `${pageInfo.name}: mobile header is visible`).toBeGreaterThan(state.viewport.width - 2);
    expect(state.headerHeight, `${pageInfo.name}: mobile header has height`).toBeGreaterThan(40);
    expect(state.moreSheetCount, `${pageInfo.name}: no More sheet exists on live-workout`).toBe(0);
    expect(state.moreLinkCount, `${pageInfo.name}: no More links exist on live-workout`).toBe(0);
  }
}

test('desktop shell restores after repeated resize cycles on every shell page', async ({ deterministic }) => {
  test.setTimeout(120_000);
  const { page, problems } = deterministic;
  await installListenerCounter(page);

  for (const pageInfo of SHELL_PAGES) {
    await test.step(pageInfo.name, async () => {
      await page.setViewportSize(DESKTOP);
      await openPage({ page }, pageInfo.url);
      await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
      await expect.poll(() => page.evaluate(() => !!window.NexusDesktopShell?.initialized?.())).toBe(true);
      const initial = await readState(page);
      expectDesktopState(initial, `${pageInfo.name} initial 1440px`);

      for (let cycle = 0; cycle < CYCLES; cycle += 1) {
        await page.setViewportSize(MOBILE);
        await expect.poll(() => page.evaluate(() => !document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
        await settleFrames(page);
        const narrow = await readState(page);

        // Core mobile state first, then the restored desktop state.
        expect(narrow.shellClass, `${pageInfo.name} cycle ${cycle + 1}: shell removed at 390px`).toBe(false);
        expect(narrow.shellActive, `${pageInfo.name} cycle ${cycle + 1}: shell inactive at 390px`).toBe(false);
        expect(narrow.headerPos, `${pageInfo.name} cycle ${cycle + 1}: header is not fixed at 390px`).toBe('sticky');
        expect(narrow.bodyPaddingLeft, `${pageInfo.name} cycle ${cycle + 1}: no rail padding at 390px`).toBe('0px');
        if (MOBILE_TABBAR_PAGES.has(pageInfo.name)) {
          expect(narrow.navDisplay, `${pageInfo.name} cycle ${cycle + 1}: tab bar visible`).not.toBe('none');
          expect(narrow.navPosition, `${pageInfo.name} cycle ${cycle + 1}: tab bar fixed`).toBe('fixed');
          expect(narrow.navRect, `${pageInfo.name} cycle ${cycle + 1}: tab bar box`).not.toBeNull();
          expect(Math.abs(narrow.navRect.bottom - narrow.viewport.height), `${pageInfo.name} cycle ${cycle + 1}: tab bar bottom`).toBeLessThanOrEqual(2);
        }

        await page.setViewportSize(DESKTOP);
        await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
        await settleFrames(page);
        const wide = await readState(page);
        expectDesktopState(wide, `${pageInfo.name} cycle ${cycle + 1} restored 1440px`);

        // The narrow state captured before widening must also have removed shell extras.
        expectMobileState(narrow, pageInfo);
      }

      const after = await readState(page);
      expectDesktopState(after, `${pageInfo.name} after ${CYCLES} cycles at 1440px`);
      expect(after.listenerLog, `${pageInfo.name}: no listeners were added by resizes`).toEqual(initial.listenerLog);
      expect(after.toggleCount, `${pageInfo.name}: one rail toggle after cycles`).toBe(1);
      expect(after.moreSheetCount, `${pageInfo.name}: More sheet count is stable`).toBe(initial.moreSheetCount);
      expect(after.moreLinkCount, `${pageInfo.name}: no More links remain on desktop`).toBe(0);
      expect(after.navLinkCount, `${pageInfo.name}: nav link count is stable`).toBe(initial.navLinkCount);
    });
  }

  // Dashboard after cycles: shortcut key, cheat sheet and command palette each act once.
  await page.setViewportSize(DESKTOP);
  await openPage({ page }, '/');
  await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
  for (let cycle = 0; cycle < CYCLES; cycle += 1) {
    await page.setViewportSize(MOBILE);
    await expect.poll(() => page.evaluate(() => !document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
    await page.setViewportSize(DESKTOP);
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
    await settleFrames(page);
  }

  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await expect(page.locator('html')).not.toHaveClass(/nx-rail-collapsed/);
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).toHaveClass(/nx-rail-collapsed/);
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).not.toHaveClass(/nx-rail-collapsed/);

  await page.keyboard.press('Shift+Slash');
  await expect(page.locator('.nx-shortcuts-panel')).toBeVisible();
  expect(await page.locator('.nx-shortcuts-backdrop').count(), 'one shortcuts panel after repeated resizes').toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.nx-shortcuts-panel')).toBeHidden();

  await page.keyboard.press('Control+k');
  await expect(page.locator('.nx-command-panel')).toBeVisible();
  expect(await page.locator('.nx-command-backdrop').count(), 'one command palette after repeated resizes').toBe(1);
  const input = page.locator('.nx-command-search input');
  await input.fill('theme');
  expect(await page.locator('.nx-command-item').count(), 'theme commands are not registered twice').toBe(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('.nx-command-panel')).toBeHidden();

  expect(problems()).toEqual([]);
});

test('desktop shell activates when a shell page first loads narrow and is widened', async ({ deterministic }) => {
  test.setTimeout(120_000);
  const { page, problems } = deterministic;
  await installListenerCounter(page);

  for (const pageInfo of SHELL_PAGES) {
    await test.step(pageInfo.name, async () => {
      await page.setViewportSize(MOBILE);
      await openPage({ page }, pageInfo.url);
      await expect(page.locator('html')).not.toHaveClass(/nx-desktop-shell/);
      const narrowInitial = await readState(page);
      expectMobileState(narrowInitial, pageInfo);

      await page.setViewportSize(DESKTOP);
      await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
      await settleFrames(page);
      const widened = await readState(page);
      expectDesktopState(widened, `${pageInfo.name} first loaded at 390px then widened to 1440px`);
      expect(widened.initialized, `${pageInfo.name}: shell boots on widen`).toBe(true);
      expect(widened.listenerLog, `${pageInfo.name}: widening adds no duplicate listeners`).toEqual(narrowInitial.listenerLog);

      await page.setViewportSize(MOBILE);
      await expect.poll(() => page.evaluate(() => !document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
      await settleFrames(page);
      expectMobileState(await readState(page), pageInfo);

      await page.setViewportSize(DESKTOP);
      await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('nx-desktop-shell'))).toBe(true);
      await settleFrames(page);
      const finalState = await readState(page);
      expectDesktopState(finalState, `${pageInfo.name} widened again`);
      expect(finalState.toggleCount, `${pageInfo.name}: still one rail toggle`).toBe(1);
      expect(finalState.navLinkCount, `${pageInfo.name}: no duplicate nav links`).toBe(widened.navLinkCount);
      expect(finalState.moreSheetCount, `${pageInfo.name}: More sheet count stays stable`).toBe(narrowInitial.moreSheetCount);
    });
  }

  expect(problems()).toEqual([]);
});
