/**
 * NEXUS-OS test helpers — single source of truth for pages, selectors,
 * theme matrix, and browser utilities. Every spec imports from here, so
 * renames in the app only ever need one fix.
 */

// ─── Pages ───────────────────────────────────────────────────────────────────
// route = data-route on the nav link (null = not in the nav bar).
export const APP_PAGES = [
  { name: 'dashboard', route: 'home', url: '/' },
  { name: 'wellness', route: 'wellness', url: '/health' },
  { name: 'gym', route: 'gym', url: '/gym' },
  { name: 'calisthenics', route: 'calisthenics', url: '/skills' },
  { name: 'grind', route: 'grind', url: '/grind' },
  { name: 'brain', route: 'brain', url: '/brain' },
  { name: 'facescan', route: null, url: '/facescan.html' },
  { name: 'live-workout', route: null, url: '/live-workout.html' },
];

export const OFFLINE_PAGE = { name: 'offline', route: null, url: '/offline.html' };
export const PAGES = [...APP_PAGES, OFFLINE_PAGE];
export const NAV_PAGES = APP_PAGES.filter((p) => p.route !== null);

// ─── Themes ──────────────────────────────────────────────────────────────────
export const THEMES = [
  { key: 'midnight', label: 'Alpine Blue' },
  { key: 'arctic-white', label: 'Lavender Mist' },
  { key: 'lock-in', label: 'Carbon Ember' },
];

export const THEME_STORAGE_KEY = 'nexus-theme';

// ─── Viewports ───────────────────────────────────────────────────────────────
export const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

// ─── Selectors ───────────────────────────────────────────────────────────────
export const SEL = {
  header: 'header.navbar[data-navbar]',
  logo: 'a.logo',
  logoText: '.logo-text',
  navPill: 'nav.nav-pill',
  navLink: (route) => `a.nav-link[data-route="${route}"]`,
  statusPill: '.status-pill',
  themeControl: '[data-theme-control]',
  themeButton: '[data-theme-button]',
  themeMenu: '[data-theme-menu]',
  themeOption: (theme) => `[data-theme-option="${theme}"]`,
  card: '[class*="card"], [class*="glass"]',
  main: 'main, [class*="main"], [class*="content"]',
};

// CSS variables that must resolve non-emptily on :root in every theme.
export const REQUIRED_CSS_VARS = ['--bg', '--card', '--border', '--t1', '--t2', '--t3', '--a1', '--a2', '--a3'];

// Expected theme-token values per theme (spot-check tokens, not the full sheet).
export const THEME_EXPECTATIONS = {
  midnight: { colorScheme: 'dark' },
  'arctic-white': { colorScheme: 'light' },
  'lock-in': { colorScheme: 'dark' },
};

// ─── Utilities ───────────────────────────────────────────────────────────────

export async function getCSSVar(page, varName) {
  return page.evaluate(
    (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(),
    varName
  );
}

export async function getActiveTheme(page) {
  return page.evaluate(() => document.documentElement.getAttribute('data-theme'));
}

/** Collects console errors/warnings + pageerrors. Call before actions, read after. */
export function collectProblems(page) {
  const problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return () => problems;
}

/** Wait for finite entrance animations to settle; ambient loops keep running. */
export async function waitForAnimations(page) {
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    await Promise.race([
      (async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.all(
          document.getAnimations()
            .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
            .map((animation) => animation.finished.catch(() => undefined))
        );
      })(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  });
}

/** Opens the theme dropdown and clicks a specific theme option. */
export async function switchTheme(page, themeKey) {
  const menu = page.locator(SEL.themeMenu).first();
  const isOpen = await menu.isVisible({ timeout: 500 }).catch(() => false);
  if (!isOpen) {
    await page.locator(SEL.themeButton).first().click();
    await menu.waitFor({ state: 'visible' });
  }
  await page.locator(SEL.themeOption(themeKey)).first().click();
  await page.waitForFunction((key) => document.documentElement.dataset.theme === key, themeKey);
}

/** Disables all CSS transitions/animations for stable screenshots. */
export const FREEZE_CSS = `*, *::before, *::after {
  animation-duration: 0ms !important;
  animation-delay: 0ms !important;
  transition-duration: 0ms !important;
  transition-delay: 0ms !important;
}`;

/**
 * Injects a @font-face mapping "Inter" to a local system face so the
 * webfont registration + load path is exercised without the CDN.
 */
export const INTER_FONTFACE_CSS = `@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 900;
  src: local('Segoe UI'), local('Helvetica Neue'), local('Arial');
}`;

/** WCAG contrast ratio between two rgb(...) strings, computed in the browser. */
export function contrastRatio(fg, bg) {
  function lum(channel) {
    function parse(rgb) {
      const hex = rgb.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
      if (hex) return [1, 2, 3].map((i) => parseInt(hex[i], 16) / 255);
      const nums = rgb.match(/-?[\d.]+/g)?.map(Number) || [0, 0, 0];
      const [r = 0, g = 0, b = 0] = nums;
      return [r, g, b].map((v) => (v > 255 ? 255 : v) / 255);
    }
    const [r, g, b] = parse(channel).map((c) =>
      c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function dateKeyOffset(offset, base = new Date()) {
  const d = new Date(base);
  d.setDate(d.getDate() - offset);
  return todayKey(d);
}
