import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, THEMES, switchTheme, waitForAnimations } from '../helpers/index.js';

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
async function touch(page, selector) {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

for (const info of APP_PAGES) {
  test(`LOCK IN rollout and reversible choice — ${info.name}`, async ({ deterministic }) => {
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
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'lock-in');
    expect(await page.evaluate(() => localStorage.getItem('nexus_lock_in_migration_v1'))).toBe('1');
    for (const theme of THEMES.filter(t => t.key !== 'lock-in')) {
      if (info.name === 'live-workout') {
        const runtime = { 'nexus-dark': 'amethyst', 'arctic-white': 'arctic', periwinkle: 'peri' }[theme.key];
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

test('theme changes synchronize between a shared page and Live Workout', async ({ deterministic, context }) => {
  const { page } = deterministic;
  await openPage({ page }, '/');
  await waitForAnimations(page);
  const other = await context.newPage();
  await other.goto('/live-workout.html');
  await choose(page, 'lock-in');
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'lock-in');
  await other.evaluate(() => applyTheme('peri'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'periwinkle');
  await other.close();
});
