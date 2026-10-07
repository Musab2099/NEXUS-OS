import { test, expect } from './fixtures.js';

test('gym completion persists and grants workout XP once', async ({ page }) => {
  await page.goto('/gym.html');
  await page.locator('#doneBtnEl').click();
  await expect(page.locator('#doneBtnEl')).not.toHaveText('Mark workout done');
  await page.reload();
  await expect(page.locator('#doneBtnEl')).not.toHaveText('Mark workout done');
  const logs = await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs);
  expect(logs.filter(log => log.xp === 50)).toHaveLength(1);
});

test('grind log records a task and XP through the form', async ({ page }) => {
  await page.goto('/grind-log.html');
  await page.locator('#taskInput').fill('Deterministic deep work');
  await page.locator('#xpInput').fill('30');
  await page.locator('#logAddBtn').click();
  await expect(page.locator('#xpTotal')).toHaveText('30');
  await page.reload();
  await expect(page.locator('#xpTotal')).toHaveText('30');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs[0].name)).toBe('Deterministic deep work');
});

test('skills tracker records a practice session through the form', async ({ page }) => {
  await page.goto('/progression-tab.html');
  await page.locator('#logVal').fill('15');
  await page.locator('#logNote').fill('Controlled hold');
  await page.locator('.logger-save-btn').click();
  await expect(page.locator('.session-item').first()).toContainText('Controlled hold');
  await page.reload();
  await expect(page.locator('.session-item').first()).toContainText('Controlled hold');
  const sessions = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('cali_skills_v1'))).flatMap(skill => skill.sessions || []));
  expect(sessions).toHaveLength(1);
  expect(sessions[0].value).toBe(15);
});
