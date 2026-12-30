/**
 * Phase 1 — Grind removal XP / rank / OVR parity.
 *
 * Fixed clock (2026-03-15 10:30) and fixed storage. Every scenario computes
 * derived state through NexusStats.fromStorage, the same model the dashboard
 * uses through NexusProgression. Totals must stay identical before and after
 * the Grind writes are removed. The only allowed difference is the removed
 * "Log 30 XP Deep Work" command-palette action.
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { waitForAnimations } from '../helpers/index.js';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'runs only on chromium-desktop');
});

const NOW = '2026-03-15T10:30:00';
const HABITS = [
  { id: 'h_water', icon: '💧', name: 'Water' },
  { id: 'h_read', icon: '📖', name: 'Read' },
];
const OLD_LOGS = {
  grind_log_v1: {
    logs: [
      { name: 'Legacy deep work', xp: 1200, cat: 'focus', date: '2026-03-01', ts: 1 },
      { name: 'Legacy study', xp: 300, cat: 'study', date: '2026-03-02', ts: 2 },
      { name: 'Gym Workout', xp: 50, cat: 'fitness', date: '2026-03-10', ts: 3 },
      { name: 'All daily habits → grind XP synergy', xp: 25, cat: 'focus', date: '2026-03-11', ts: 4 },
    ],
  },
  'wellness:habits': HABITS,
  'wellness:done:2026-03-09': ['h_water', 'h_read'],
  'wellness:done:2026-03-10': ['h_water'],
  'gym_schedule_v1': [1, 2, 4, 5],
};

async function readDerived(page) {
  return page.evaluate((iso) => {
    const state = window.NexusStats.fromStorage(localStorage, new Date(iso));
    return {
      totalXP: state.totalXP,
      rank: state.rank.name,
      ovr: state.ovr,
      xpIntoLevel: state.xpIntoLevel,
    };
  }, NOW);
}

test.describe('Phase 1 — XP parity: old logs only', () => {
  test.use({ det: { storage: OLD_LOGS } });
  test('old logs only', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const derived = await readDerived(page);
    console.log('PARITY old logs only', JSON.stringify(derived));
    expect(derived).toEqual({ totalXP: 1600, rank: 'Quartz III', ovr: 12, xpIntoLevel: 100 });
  });
});

test.describe('Phase 1 — XP parity: a new completed workout', () => {
  test.use({ det: { storage: { 'gym_schedule_v1': [1, 2, 4, 5] } } });
  test('a new completed workout', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await page.locator('#doneBtnEl').click();
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);
    const derived = await readDerived(page);
    console.log('PARITY new completed workout', JSON.stringify(derived));
    expect(derived).toEqual({ totalXP: 50, rank: 'Opal III', ovr: 6, xpIntoLevel: 50 });
  });
});

test.describe('Phase 1 — XP parity: all habits done', () => {
  test.use({ det: { storage: { 'wellness:habits': HABITS } } });
  test('all habits done', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="habits"]').click();
    const checks = page.locator('.habit-check');
    expect(await checks.count()).toBe(2);
    await checks.nth(0).click();
    await checks.nth(1).click();
    await expect(page.locator('#habitTitle')).toHaveText(/2 \/ 2 done today/);
    const derived = await readDerived(page);
    console.log('PARITY all habits done', JSON.stringify(derived));
    expect(derived).toEqual({ totalXP: 25, rank: 'Opal III', ovr: 4, xpIntoLevel: 25 });
  });
});

test.describe('Phase 1 — XP parity: a dashboard quick-log', () => {
  // Sunday is a training day for this scenario so the Workout quick-log runs.
  test.use({ det: { storage: { 'gym_schedule_v1': [0, 2, 4, 5] } } });
  test('a dashboard quick-log', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    // Wait for the dashboard reveal animations to finish, then bring the
    // quick-log row into view with an instant scroll. Smooth scrolling makes
    // Playwright restart its own scroll on each click retry.
    await waitForAnimations(page);
    await page.locator('#qaWorkout').evaluate((el) => { el.scrollIntoView({ behavior: 'instant', block: 'center' }); });
    await expect(page.locator('#qaWorkout')).toBeInViewport();
    await page.locator('#qaWorkout').click();
    await page.locator('#qaMood').click();
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const derived = await readDerived(page);
    console.log('PARITY dashboard quick-log', JSON.stringify(derived));
    // Sleep opens the Wellness form instead of writing an entry, so the
    // quick-log path earns workout (50) + mood (5) XP only.
    expect(derived).toEqual({ totalXP: 55, rank: 'Opal III', ovr: 6, xpIntoLevel: 55 });
    await page.locator('#qaSleep').click();
    await expect(page).toHaveURL(/\/health#sleep$/);
    expect(await page.evaluate(() => localStorage.getItem('wellness:sleep'))).toBeNull();
  });
});

test.describe('Phase 1 — XP parity: reload and re-completion', () => {
  test.use({ det: { storage: { 'gym_schedule_v1': [0, 2, 4, 5] } } });
  test('reload and re-completion on the same day', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await page.locator('#doneBtnEl').click();
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);
    const first = await readDerived(page);

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);
    await page.locator('#doneBtnEl').click();
    const afterReload = await readDerived(page);

    console.log('PARITY reload/re-completion', JSON.stringify({ first, afterReload }));
    expect(first).toEqual({ totalXP: 50, rank: 'Opal III', ovr: 6, xpIntoLevel: 50 });
    expect(afterReload).toEqual(first);
  });
});

test.describe('Phase 1 — XP parity: removed Deep Work action', () => {
  test('removed Deep Work palette action is gone and adds no XP', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-search input').fill('deep work');
    await expect(page.locator('.nx-command-item:has-text("Log 30 XP Deep Work")')).toHaveCount(0);
    await popupCount(page);
    await page.locator('.nx-command-search input').fill('grind');
    await expect(page.locator('.nx-command-item:has-text("Open Grind Log")')).toHaveCount(0);
    await page.keyboard.press('Escape');

    const derived = await readDerived(page);
    console.log('PARITY deep work removed', JSON.stringify(derived));
    expect(derived.totalXP).toBe(0);
  });
});

async function popupCount(page) {
  return page.locator('.nx-command-item').count();
}
