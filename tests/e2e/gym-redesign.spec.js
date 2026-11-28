import { test, expect, openPage } from '../helpers/deterministic.js';

// WebKit stalls the animation timeline under the fixture's fixed clock, so
// entrance transitions stay running and taps never resolve as stable. Drop
// entrance motion like the theme rollout spec does; the pinned clock stays so
// the schedule assertions still describe the same day.
test.use({ reducedMotion: 'reduce', hasTouch: true });

const TRAINING_SCHEDULE = [0, 2, 4, 5];

async function openTrainingGym(page) {
  await openPage({ page }, '/gym');
  await page.evaluate((schedule) => localStorage.setItem('gym_schedule_v1', JSON.stringify(schedule)), TRAINING_SCHEDULE);
  await page.reload({ waitUntil: 'load' });
  await settleEntranceMotion(page);
}

async function settleEntranceMotion(page) {
  // Let the page's short entrance transition settle before interacting. This
  // keeps WebKit mobile's hit testing reliable while preserving real taps.
  await page.waitForTimeout(1_000);
}

test.describe('Gym tracker redesign', () => {
  test.beforeEach(async ({ deterministic }) => {
    // The shared suite runs browser projects concurrently; WebKit on this
    // host can take longer than the default action budget to settle taps.
    deterministic.page.setDefaultTimeout(30_000);
  });

  test('week strip highlights training days and previews without replacing today', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await page.setViewportSize({ width: 375, height: 812 });
    await openTrainingGym(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(page.locator('.week-day.training')).toHaveCount(4);
    await expect(page.locator('.week-day.today')).toHaveClass(/training/);
    await page.locator('.day-tab').nth(1).click();
    await expect(page.locator('#weekPreview')).toContainText(/Previewing/);
    await expect(page.locator('#todayCard h2')).toHaveText('Push + Core');
  });

  test('start, complete a set, fast-forward rest, and finish', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await openTrainingGym(page);
    await page.locator('#startWorkout').click();
    await expect(page.locator('#activeWorkout')).toBeVisible();
    await settleEntranceMotion(page);
    await page.locator('.set-toggle').first().click();
    await expect(page.locator('#restTimer')).not.toHaveText('Ready');
    await page.clock.setSystemTime(new Date('2026-03-15T10:32:00'));
    await expect(page.locator('#restTimer')).toHaveText('Ready');
    await page.locator('#finishWorkout').click();
    await expect(page.locator('#activeWorkout')).toBeHidden();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ibrahim_gym_done') || '{}'));
    expect(saved['2026-03-15']).toBeGreaterThanOrEqual(1);
  });

  test('continues a persisted in-progress workout after reload', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await openTrainingGym(page);
    await page.locator('#startWorkout').click();
    await settleEntranceMotion(page);
    await page.locator('.set-toggle').first().click();
    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#startWorkout')).toHaveText('Continue Workout');
    await page.locator('#startWorkout').click();
    await expect(page.locator('.set-toggle.complete')).toHaveCount(1);
  });

  test('renders the recovery card on an unscheduled day', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await expect(page.locator('#todayCard h2')).toHaveText('Active Recovery & Sleep');
    await expect(page.locator('#todayCard')).toContainText('Next:');
  });

  test('settings saves a four-day split and updates the strip', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await settleEntranceMotion(page);
    await page.locator('#openSettings').click();
    await expect(page.locator('#settingsModal')).toBeVisible();
    await settleEntranceMotion(page);
    await page.locator('#splitPicker button[data-day="5"]').click();
    await settleEntranceMotion(page);
    await page.locator('#splitPicker button[data-day="0"]').click();
    await settleEntranceMotion(page);
    await page.locator('#saveSchedule').click();
    const schedule = await page.evaluate(() => JSON.parse(localStorage.getItem('gym_schedule_v1') || '[]'));
    expect(schedule).toHaveLength(4);
    await expect(page.locator('.week-day.training')).toHaveCount(4);
  });

  test('set controls meet mobile tap target and every theme renders', async ({ deterministic }) => {
    test.setTimeout(60_000);
    const { page } = deterministic;
    await openTrainingGym(page);
    await page.locator('#startWorkout').click();
    await settleEntranceMotion(page);
    const box = await page.locator('.set-toggle').first().boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    for (const theme of ['nexus-dark', 'arctic-white', 'periwinkle', 'lock-in']) {
      await page.evaluate((nextTheme) => window.NexusTheme.set(nextTheme), theme);
      await expect(page.locator('.sticky-workout-bar')).toBeVisible();
      expect(await page.locator('html').getAttribute('data-theme')).toBe(theme);
      await expect.poll(() => page.locator('meta[name="theme-color"]').getAttribute('content')).toBe(await page.locator('html').evaluate((html) => getComputedStyle(html).getPropertyValue('--bg').trim()));
    }
  });
});
