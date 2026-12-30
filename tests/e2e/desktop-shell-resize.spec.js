import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES } from '../helpers/index.js';

test('top navigation adapts across desktop and mobile widths', async ({ deterministic }) => {
  test.setTimeout(120_000);
  const { page } = deterministic;
  for (const info of APP_PAGES.filter(p => p.route)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage({ page }, info.url);
    const header = page.locator('header.navbar[data-navbar]');
    await expect(header).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
    const desktop = await header.boundingBox();
    expect(desktop.width).toBeGreaterThan(1000);
    expect(desktop.y).toBeLessThanOrEqual(1);
    await expect(header.locator('.nav-pill')).toBeVisible();
    for (let i = 0; i < 2; i++) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('html')).not.toHaveClass(/nx-desktop-shell/);
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
      await expect(header).toHaveCount(1);
      await expect(header.locator('.nav-pill')).toHaveCount(1);
    }
  }
});

test('compact navigation preference survives resize and reload', async ({ deterministic }) => {
  const { page } = deterministic;
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage({ page }, '/');
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
  await page.keyboard.press('BracketLeft');
  await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
});
