/**
 * Phase 1 — Grind Log removal checks.
 *
 * The page, navigation entries, shortcuts, command-palette actions, manifest
 * mention and service-worker entries are gone. Old Grind data stays readable,
 * and no remaining page writes new Grind data.
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, OFFLINE_PAGE, waitForAnimations } from '../helpers/index.js';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'runs only on chromium-desktop');
});

test.describe('Phase 1 — removed routes redirect', () => {
  test('/grind redirects to the dashboard', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.goto('/grind', { waitUntil: 'load' });
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.greeting-h1')).toBeVisible();
    await expect(page.locator('#taskInput')).toHaveCount(0);
  });

  test('/grind-log.html redirects to the dashboard', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.goto('/grind-log.html', { waitUntil: 'load' });
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.greeting-h1')).toBeVisible();
  });
});

test.describe('Phase 1 — no Grind navigation entries', () => {
  test('every page header has no Grind link', async ({ deterministic }) => {
    const { page } = deterministic;
    for (const info of APP_PAGES) {
      await openPage({ page }, info.url);
      await expect(page.locator('a[href="/grind"], a[href="/grind-log.html"], [data-route="grind"]'), `${info.name} still links to Grind`).toHaveCount(0);
    }
  });

  test('offline page has no Grind link', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, OFFLINE_PAGE.url);
    await expect(page.locator('a[href="/grind"]')).toHaveCount(0);
    await expect(page.locator('.offline-list')).not.toContainText(/grind/i);
  });
});

test.describe('Phase 1 — dashboard no longer shows Grind', () => {
  test('dashboard removes the Grind card, link and today entry', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ name: 'Old work', xp: 100, cat: 'focus', date: '2026-03-15', ts: 1 }] }));
    });
    await openPage({ page }, '/');
    await expect(page.locator('#grindTotalXP')).toHaveCount(0);
    await expect(page.locator('.c-grind')).toHaveCount(0);
    await expect(page.locator('a[href="/grind-log.html"]')).toHaveCount(0);
    await expect(page.locator('#athleteTodayRows')).not.toContainText(/Grind/i);

    // Legacy data still drives the derived XP/rank card and stays untouched.
    await page.locator('#dashboardDetails').evaluate((el) => { el.open = true; });
    await expect(page.locator('#ovrTotalXp')).toHaveText('100 XP earned');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs)).toEqual([
      { name: 'Old work', xp: 100, cat: 'focus', date: '2026-03-15', ts: 1 },
    ]);
  });
});

test.describe('Phase 1 — no new Grind writes: workout', () => {
  test.use({ det: { storage: { 'gym_schedule_v1': [1, 2, 4, 5] } } });
  test('workout completion does not write grind_log_v1', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await page.locator('#doneBtnEl').click();
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);
    expect(await page.evaluate(() => localStorage.getItem('grind_log_v1'))).toBeNull();
  });
});

test.describe('Phase 1 — no new Grind writes: habits', () => {
  test.use({ det: { storage: { 'wellness:habits': [{ id: 'h1', icon: '💧', name: 'Water' }, { id: 'h2', icon: '📖', name: 'Read' }] } } });
  test('completing all habits does not write grind_log_v1', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="habits"]').click();
    await page.locator('.habit-check').nth(0).click();
    await page.locator('.habit-check').nth(1).click();
    await expect(page.locator('#habitTitle')).toHaveText(/2 \/ 2 done today/);
    expect(await page.evaluate(() => localStorage.getItem('grind_log_v1'))).toBeNull();
  });
});

test.describe('Phase 1 — no new Grind writes: dashboard quick-log', () => {
  test.use({ det: { storage: { 'gym_schedule_v1': [0, 2, 4, 5] } } });
  test('dashboard quick-log does not write grind_log_v1', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate((el) => { el.open = true; });
    await waitForAnimations(page);
    await page.locator('#qaWorkout').evaluate((el) => { el.scrollIntoView({ behavior: 'instant', block: 'center' }); });
    await expect(page.locator('#qaWorkout')).toBeInViewport();
    await page.locator('#qaWorkout').click();
    await page.locator('#qaSleep').click();
    await page.locator('#qaMood').click();
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    expect(await page.evaluate(() => localStorage.getItem('grind_log_v1'))).toBeNull();
  });
});
