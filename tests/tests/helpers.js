/**
 * NEXUS-OS Test Helpers
 *
 * Single source of truth for selectors, page routes, and utilities.
 * When an agent renames something, fix it here — every spec inherits the fix.
 *
 * NEXUS is a multi-page app (not SPA). Navigation goes to real HTML files.
 * Each page has an identical static <header> wired by topbar.js.
 */

// ─── Pages ────────────────────────────────────────────────────────────────────
// All routable pages. `route` = data-route on the nav-link (null = no nav link).
export const APP_PAGES = [
  { name: 'dashboard',     route: 'home',          url: '/' },
  { name: 'wellness',      route: 'wellness',       url: '/health' },
  { name: 'gym',           route: 'gym',            url: '/gym' },
  { name: 'calisthenics',  route: 'calisthenics',   url: '/skills' },
  { name: 'grind',         route: 'grind',          url: '/grind' },
  { name: 'facescan',      route: null,             url: '/facescan.html' },
  { name: 'live-workout',  route: null,             url: '/live-workout.html' },
];

// Pages reachable from the nav bar (have a data-route link)
export const PAGES = [...APP_PAGES, { name: 'offline', route: null, url: '/offline.html' }];
export const NAV_PAGES = APP_PAGES.filter(p => p.route !== null);

// ─── Selectors ────────────────────────────────────────────────────────────────
export const SEL = {
  // Header (same on every page — defined in HTML, not injected by topbar.js)
  header:       'header.navbar[data-navbar]',
  logo:         'a.logo',
  logoText:     '.logo-text',
  navPill:      'nav.nav-pill',
  navLink:      (route) => `a.nav-link[data-route="${route}"]`,
  statusPill:   '.status-pill',

  // Theme controls
  themeControl: '[data-theme-control]',
  themeButton:  '[data-theme-button]',
  themeMenu:    '[data-theme-menu]',
  themeOption:  (theme) => `[data-theme-option="${theme}"]`,

  // Cards / content
  card:         '[class*="card"], [class*="glass"]',
  main:         'main, [class*="main"], [class*="content"]',
};

// Theme identifiers (values used in data-theme-option buttons + localStorage)
export const THEMES = [
  { key: 'nexus-dark',    label: 'NEXUS Dark' },
  { key: 'arctic-white',  label: 'Arctic White' },
  { key: 'periwinkle',    label: 'Focus' },
];

// localStorage key for the active theme
export const THEME_STORAGE_KEY = 'nexus-theme';

// CSS variables that must be defined on :root in every theme
export const REQUIRED_CSS_VARS = [
  '--bg', '--card', '--border',
  '--t1', '--t2', '--t3',
  '--a1', '--a2', '--a3',
];

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Returns the computed value of a CSS custom property on :root */
export async function getCSSVar(page, varName) {
  return page.evaluate(
    (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(),
    varName
  );
}

/** Returns the current data-theme value from <html> */
export async function getActiveTheme(page) {
  return page.evaluate(() => document.documentElement.getAttribute('data-theme'));
}

/** Collects console errors + uncaught exceptions. Call before action, read after. */
export function collectErrors(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => errors;
}

/** Wait for finite entrance animations, leaving ambient loops running. */
export async function waitForAnimations(page) {
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().filter(animation =>
      animation.effect?.getComputedTiming().iterations !== Infinity
    ).map(animation => animation.finished.catch(() => undefined)));
  });
}

/** Opens the theme dropdown and clicks a specific theme option */
export async function switchTheme(page, themeKey) {
  const btn = page.locator(SEL.themeButton).first();
  // Open dropdown if menu isn't visible
  const menu = page.locator(SEL.themeMenu).first();
  const isOpen = await menu.isVisible({ timeout: 500 }).catch(() => false);
  if (!isOpen) {
    await btn.click();
    await menu.waitFor({ state: 'visible' });
  }
  await page.locator(SEL.themeOption(themeKey)).first().click();
  await page.waitForFunction(key => document.documentElement.dataset.theme === key, themeKey);
}

/** Disables all CSS transitions/animations for stable screenshots */
export const FREEZE_CSS = `
  *, *::before, *::after {
    animation-duration: 0ms !important;
    animation-delay: 0ms !important;
    transition-duration: 0ms !important;
    transition-delay: 0ms !important;
  }
`;
