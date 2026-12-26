import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, THEMES, waitForAnimations } from '../helpers/index.js';

// WebKit's frozen wall clock can leave entrance transforms perpetually unstable.
// Exercise real accessible controls with reduced motion, not forced clicks.
test.use({ reducedMotion: 'reduce', hasTouch: true, det: { realClock: true } });

async function choose(page, key) {
  const trigger = page.locator('[data-theme-button]').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const option = page.locator(`[data-theme-option="${key}"]`).first();
  await expect(option).toBeVisible();
  await option.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', key);
}

const RUNTIME_THEME = {
  'lock-in': 'lock-in',
  midnight: 'midnight',
  'arctic-white': 'arctic',
};

for (const info of APP_PAGES) {
  test(`theme choice persists and switches — ${info.name}`, async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('theme-rollout-prepared')) return;
      localStorage.removeItem('nexus_lock_in_migration_v1');
      localStorage.setItem('nexus-theme', 'arctic-white');
      localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [] }));
      sessionStorage.setItem('theme-rollout-prepared', '1');
    });
    await openPage({ page }, info.url);
    await waitForAnimations(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', info.name === 'live-workout' ? RUNTIME_THEME['arctic-white'] : 'arctic-white');
    expect(await page.evaluate(() => localStorage.getItem('nexus_lock_in_migration_v1'))).toBe('1');
    for (const theme of THEMES.filter(t => t.key !== 'arctic-white')) {
      if (info.name === 'live-workout') {
        const runtime = RUNTIME_THEME[theme.key];
        const option = page.locator(`[data-t="${runtime}"]`);
        await expect(option).toBeVisible();
        await option.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('html')).toHaveAttribute('data-theme', runtime);
      } else await choose(page, theme.key);
      await page.reload();
      await waitForAnimations(page);
      expect(await page.evaluate(() => localStorage.getItem('nexus-theme'))).toBe(theme.key);
    }
    if (info.name === 'live-workout') {
      await page.locator('[data-t="lock-in"]').focus();
      await page.keyboard.press('Enter');
    } else await choose(page, 'lock-in');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lock-in');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs)).toEqual([]);
    expect(problems()).toEqual([]);
  });
}

test.describe('legacy theme migration', () => {
  for (const stored of ['nexus-dark', 'amethyst', 'periwinkle', 'peri', 'focus']) {
    test(`stored "${stored}" normalizes to Alpine Blue`, async ({ deterministic }) => {
      const { page, problems } = deterministic;
      await page.addInitScript((value) => {
        if (sessionStorage.getItem('theme-migration-prepared')) return;
        localStorage.setItem('nexus-theme', value);
        localStorage.setItem('nexus_lock_in_migration_v1', '1');
        sessionStorage.setItem('theme-migration-prepared', '1');
      }, stored);
      await openPage({ page }, '/');
      await waitForAnimations(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
      expect(await page.evaluate(() => localStorage.getItem('nexus-theme'))).toBe('midnight');
      expect(problems()).toEqual([]);
    });
  }

  for (const kept of ['lock-in', 'arctic-white']) {
    test(`stored "${kept}" is kept`, async ({ deterministic }) => {
      const { page, problems } = deterministic;
      await page.addInitScript((value) => {
        if (sessionStorage.getItem('theme-migration-prepared')) return;
        localStorage.setItem('nexus-theme', value);
        localStorage.setItem('nexus_lock_in_migration_v1', '1');
        sessionStorage.setItem('theme-migration-prepared', '1');
      }, kept);
      await openPage({ page }, '/');
      await waitForAnimations(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', kept);
      expect(await page.evaluate(() => localStorage.getItem('nexus-theme'))).toBe(kept);
      expect(problems()).toEqual([]);
    });
  }
});

test('new user defaults to Alpine Blue', async ({ deterministic }) => {
  const { page, problems } = deterministic;
  await page.addInitScript(() => {
    if (sessionStorage.getItem('theme-new-user-prepared')) return;
    localStorage.removeItem('nexus-theme');
    localStorage.removeItem('nexus_theme');
    localStorage.removeItem('nexus-theme-index');
    localStorage.removeItem('nexus_lock_in_migration_v1');
    sessionStorage.setItem('theme-new-user-prepared', '1');
  });
  await openPage({ page }, '/');
  await waitForAnimations(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  expect(await page.evaluate(() => localStorage.getItem('nexus-theme'))).toBe('midnight');
  expect(problems()).toEqual([]);
});

for (const stored of ['not-a-theme', '__proto__', 'constructor', '"quoted"']) {
  test(`garbage stored value "${stored}" falls back to Alpine Blue without console errors`, async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await page.addInitScript((value) => {
      if (sessionStorage.getItem('theme-garbage-prepared')) return;
      localStorage.setItem('nexus-theme', value);
      localStorage.setItem('nexus_lock_in_migration_v1', '1');
      sessionStorage.setItem('theme-garbage-prepared', '1');
    }, stored);
    await openPage({ page }, '/');
    await waitForAnimations(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    expect(problems()).toEqual([]);
  });
}

test('theme changes synchronize between a shared page and Live Workout', async ({ deterministic, context }) => {
  const { page } = deterministic;
  await openPage({ page }, '/');
  await waitForAnimations(page);
  const other = await context.newPage();
  await other.goto('/live-workout.html');
  await choose(page, 'lock-in');
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'lock-in');
  await other.evaluate(() => applyTheme('midnight'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  await other.close();
});
