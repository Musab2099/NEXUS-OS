import { test, expect, openPage } from '../helpers/deterministic.js';

test.use({ reducedMotion: 'reduce', det: { realClock: true } });

test.describe('Athlete dashboard layout', () => {
  for (const width of [390, 768, 1024, 1440, 1920]) {
    test(`prioritizes training at ${width}px`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize({ width, height: 900 });
      await openPage({ page }, '/');
      const training = page.locator('#athleteTraining');
      await expect(training).toBeVisible();
      await expect(page.locator('#athleteWorkoutLink')).toBeVisible();
      for (const selector of ['#weekDays', '#athleteSkills', '#athleteToday', '#athleteConsistency']) {
        await expect(page.locator(selector)).toBeVisible();
      }
      const layout = await page.evaluate(() => {
        const training = document.querySelector('#athleteTraining').getBoundingClientRect();
        const rank = document.querySelector('.athlete-grid .c-pulse').getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          training: { x: training.x, y: document.querySelector('#athleteTraining').offsetTop, width: training.width, bottom: document.querySelector('#athleteTraining').offsetTop + document.querySelector('#athleteTraining').offsetHeight },
          rank: { x: rank.x, y: document.querySelector('.athlete-grid .c-pulse').offsetTop, width: rank.width } };
      });
      expect(layout.overflow).toBeLessThanOrEqual(1);
      if (width >= 1024) {
        expect(layout.rank.x).toBeGreaterThanOrEqual(layout.training.x + layout.training.width - 2);
        expect(Math.abs(layout.rank.y - layout.training.y)).toBeLessThanOrEqual(2);
      } else if (width === 390) {
        expect(layout.rank.y).toBeGreaterThanOrEqual(layout.training.bottom - 2);
      }
    });
  }

  test('saved split and recovery days determine the training action', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      const today = new Date().getDay();
      localStorage.setItem('gym_schedule_v1', JSON.stringify([today, (today + 1) % 7, (today + 2) % 7, (today + 3) % 7]));
    });
    await openPage({ page }, '/');
    await expect(page.locator('#athleteTrainingTitle')).toContainText('Push');
    await page.locator('#athleteWorkoutLink').press('Enter');
    await expect(page).toHaveURL(/gym/);
  });

  test('legacy dashboard features remain accessible', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const details = page.locator('#dashboardDetails');
    await expect(details).toBeVisible();
    await details.locator('summary').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.c-brain')).toBeVisible();
    await expect(page.locator('#goals-section')).toBeVisible();
  });

  test('recovery day does not offer a scheduled workout', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      const today = new Date().getDay();
      localStorage.setItem('gym_schedule_v1', JSON.stringify([1, 2, 3, 4].map(n => (today + n) % 7)));
    });
    await openPage({ page }, '/');
    await expect(page.locator('#athleteTrainingTitle')).toContainText(/recovery|rest/i);
    await expect(page.locator('#athleteWorkoutLink')).not.toHaveText(/start workout/i);
  });
});
