import { createRequire } from 'node:module';
import { test, expect, openPage } from '../helpers/deterministic.js';
import { PAGES } from '../helpers/index.js';
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

for (const info of PAGES) {
  test(`WCAG A/AA audit — ${info.name}`, async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, info.url);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addScriptTag({ path: axePath });
    const results = await page.evaluate(async () => {
      await document.fonts.ready;
      return axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } });
    });
    expect(results.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) }))).toEqual([]);
  });
}

test.describe('Carbon Ember accessibility', () => {
  test.use({ det: { storage: { 'nexus-theme': 'lock-in' } } });
  for (const info of PAGES) {
    test(`Carbon Ember WCAG audit — ${info.name}`, async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, info.url);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addScriptTag({ path: axePath });
      const results = await page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } }));
      expect(results.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) }))).toEqual([]);
    });
  }
});

test('theme chooser operates by keyboard and Escape returns focus', async ({ deterministic }) => {
  const { page } = deterministic;
  await openPage({ page }, '/');
  const trigger = page.locator('[data-theme-button]').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-theme-menu]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-theme-menu]').first()).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('command palette contains keyboard focus and restores it on Escape', async ({ deterministic }) => {
  const { page } = deterministic;
  await openPage({ page }, '/');
  const trigger = page.locator('[data-theme-button]').first();
  await trigger.focus();
  await page.keyboard.press('Control+KeyK');
  await expect(page.locator('.nx-command-panel')).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('.nx-command-panel'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});
