/**
 * Desktop keyboard shortcuts + command palette — chromium-desktop only.
 *
 * Covers the NEXUS 2.0 desktop keyboard layer at >= 1024px:
 *   - existing command palette extended with desktop quick actions + ARIA
 *   - g-then-key navigation, '[' rail toggle, '?' cheat sheet
 *   - guards for inputs, modifiers, open dialogs/workout panel and open overlays
 *   - full-screen snapshots of the palette and cheat sheet (new baselines)
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { FREEZE_CSS } from '../helpers/index.js';

const DESKTOP_ONLY = 'chromium-desktop';

test.beforeEach(async ({}, testInfo) => {
  test.skip(
    testInfo.project.name !== DESKTOP_ONLY,
    'desktop keys specs run on chromium-desktop only — mobile and WebKit projects cover their own matrices'
  );
});

const freezeForShot = async (page) => {
  await page.addStyleTag({ content: FREEZE_CSS });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.race([
      Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined))),
      new Promise(resolve => setTimeout(resolve, 1000)),
    ]);
  });
};

test.describe('desktop keys — command palette', () => {
  test('Ctrl+K opens, searches quick actions, arrow-navigates and Enter runs the action', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.evaluate(() => window.NexusTheme.set('lock-in'));

    await page.keyboard.press('Control+k');
    const panel = page.locator('.nx-command-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'dialog');
    await expect(panel).toHaveAttribute('aria-modal', 'true');
    await expect(panel).toHaveAttribute('aria-labelledby', 'nx-command-title');

    const input = page.locator('.nx-command-search input');
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-label', 'Search commands');
    await expect(input).toHaveAttribute('aria-controls', 'nx-command-results');
    await expect(page.locator('#nx-command-results')).toHaveAttribute('role', 'listbox');

    // Empty query shows the 11 base commands after the Grind Log and Deep Work actions were removed.
    await expect(page.locator('.nx-command-item')).toHaveCount(11);
    await expect(page.locator('.nx-command-item[role="option"]')).toHaveCount(11);

    await input.fill('theme');
    const items = page.locator('.nx-command-item');
    await expect(items).toHaveCount(3);
    const first = await input.getAttribute('aria-activedescendant');
    expect(first).toMatch(/^nx-command-opt-\d+$/);
    await expect(page.locator('#' + first)).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('ArrowDown');
    const second = await input.getAttribute('aria-activedescendant');
    expect(second).not.toBe(first);
    await expect(page.locator('#' + second)).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('midnight');
  });

  test('Enter navigates to the selected module and Esc restores focus', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');

    const trigger = page.locator('[data-theme-button]').first();
    await trigger.focus();
    await page.keyboard.press('Control+k');
    const input = page.locator('.nx-command-search input');
    await expect(input).toBeFocused();
    await input.fill('brain');
    await expect(page.locator('.nx-command-item.is-selected')).toContainText('Open Brain');
    await page.keyboard.press('Enter');
    await page.waitForURL((url) => url.pathname === '/brain');
    await expect(page.locator('.nx-command-panel')).toBeHidden();

    await openPage({ page }, '/');
    await trigger.focus();
    await page.keyboard.press('Control+k');
    await expect(page.locator('.nx-command-panel')).toBeVisible();
    await expect(page.locator('.nx-command-search input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.nx-command-panel')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('palette can toggle the sidebar and start the gym workout in place', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => { if (!sessionStorage.getItem('rail-test-seeded')) { localStorage.setItem('nexus_top_navigation_compact', '0'); sessionStorage.setItem('rail-test-seeded', '1'); } });
    await openPage({ page }, '/');
    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-search input').fill('navigation labels');
    const sidebar = page.locator('.nx-command-item').filter({ hasText: 'Toggle Navigation Labels' });
    await expect(sidebar).toBeVisible();
    await sidebar.click();
    await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nexus_top_navigation_compact'))).toBe('1');

    // Sunday is a training day for this check so #startWorkout exists.
    await page.evaluate(() => localStorage.setItem('gym_schedule_v1', JSON.stringify([0, 2, 4, 5])));
    await openPage({ page }, '/gym');
    await expect(page.locator('#startWorkout')).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-search input').fill('active workout');
    const startHere = page.locator('.nx-command-item').filter({ hasText: 'Start Workout Here' });
    await expect(startHere).toBeVisible();
    await startHere.click();
    await expect(page.locator('#activeWorkout')).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement.closest('#activeWorkout'))).toBe(true);
  });
});

test.describe('desktop keys — shortcuts', () => {
  test('g then key navigates using the page key map', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');

    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await page.waitForURL((url) => url.pathname === '/brain');

    await page.keyboard.press('g');
    await page.keyboard.press('d');
    await page.waitForURL((url) => url.pathname === '/');
  });

  test('g shortcuts do not fire while typing in an input', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/skills');
    const input = page.locator('#logNote');
    await input.focus();
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('Shift+Slash');
    await page.waitForTimeout(250);
    expect(new URL(page.url()).pathname).toBe('/skills');
    await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
    await expect(page.locator('.nx-shortcuts-panel')).toBeHidden();
    await expect(input).toHaveValue('gb[?');
  });

  test('the removed Grind Log shortcut is not in the page key map', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const labels = await page.evaluate(() => window.NexusDesktopKeys.pages.map((entry) => entry.label));
    expect(labels).not.toContain('Grind Log');
    await page.keyboard.press('g');
    await page.keyboard.press('l');
    await page.waitForTimeout(250);
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('[ toggles the rail and the state persists after reload', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => { if (!sessionStorage.getItem('rail-test-seeded')) { localStorage.setItem('nexus_top_navigation_compact', '0'); sessionStorage.setItem('rail-test-seeded', '1'); } });
    await openPage({ page }, '/');
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);

    await page.keyboard.press('[');
    await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);
    expect(await page.evaluate(() => localStorage.getItem('nexus_top_navigation_compact'))).toBe('1');

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
    await expect(page.locator('html')).toHaveClass(/nx-nav-compact/);

    await page.keyboard.press('[');
    await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
    expect(await page.evaluate(() => localStorage.getItem('nexus_top_navigation_compact'))).toBe('0');
  });

  test('? opens the cheat sheet and Esc closes it with focus restored', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const trigger = page.locator('[data-theme-button]').first();
    await trigger.focus();

    await page.keyboard.press('Shift+Slash');
    const panel = page.locator('.nx-shortcuts-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'dialog');
    await expect(panel).toHaveAttribute('aria-modal', 'true');
    await expect(panel).toHaveAttribute('aria-labelledby', 'nx-shortcuts-title');
    await expect(page.locator('#nx-shortcuts-title')).toHaveText('Keyboard shortcuts');
    expect(await page.evaluate(() => !!document.activeElement.closest('.nx-shortcuts-panel'))).toBe(true);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('shortcuts are inert while the palette is open', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.keyboard.press('Control+k');
    const input = page.locator('.nx-command-search input');
    await expect(input).toBeFocused();

    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await page.keyboard.press('Shift+Slash');
    await page.waitForTimeout(250);

    expect(new URL(page.url()).pathname).toBe('/');
    await expect(page.locator('html')).not.toHaveClass(/nx-nav-compact/);
    await expect(page.locator('.nx-command-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.nx-command-panel')).toBeHidden();
    await expect(page.locator('.nx-shortcuts-panel')).toBeHidden();
  });

  test('shortcuts stay inert below 1024px', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.setViewportSize({ width: 900, height: 800 });
    await openPage({ page }, '/');

    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await page.keyboard.press('BracketLeft');
    await page.keyboard.press('Shift+Slash');
    await page.waitForTimeout(250);

    expect(new URL(page.url()).pathname).toBe('/');
    await expect(page.locator('html')).not.toHaveClass(/nx-desktop-shell/);
    await expect(page.locator('.nx-shortcuts-panel')).toHaveCount(0);
  });
});

test.describe('desktop keys — snapshots', () => {
  test.use({ det: { storage: { 'nexus-theme': 'midnight' } } });

  test('command palette open — 1440x900 midnight', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage({ page }, '/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-panel').waitFor({ state: 'visible' });
    await freezeForShot(page);
    await expect(page.locator('.nx-command-backdrop')).toHaveScreenshot('desktop-keys-palette-open.png', {
      maxDiffPixelRatio: 0.01,
    });
  });

  test('shortcut cheat sheet open — 1440x900 midnight', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage({ page }, '/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await page.keyboard.press('Shift+Slash');
    await page.locator('.nx-shortcuts-panel').waitFor({ state: 'visible' });
    await freezeForShot(page);
    await expect(page.locator('.nx-shortcuts-backdrop')).toHaveScreenshot('desktop-keys-cheatsheet-open.png', {
      maxDiffPixelRatio: 0.01,
    });
  });
});
