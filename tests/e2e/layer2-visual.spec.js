/**
 * Layer 2 — Visual regression.
 *
 * Full-page screenshots: every page × every theme × both viewports, with
 * animations frozen, the wall clock pinned, and Math.random seeded (both via
 * the deterministic fixture), so the only variable is the app's own markup.
 * Component screenshots capture key UI in isolation, including empty states,
 * seeded states, long-content overflow, and the command palette modal.
 *
 * Baselines are committed; regenerate deliberately with:
 *   npm run test:update-snapshots  (inside tests/)
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, OFFLINE_PAGE, THEMES, VIEWPORTS, SEL, switchTheme, FREEZE_CSS } from '../helpers/index.js';

const MATRIX_PAGES = [...APP_PAGES, OFFLINE_PAGE];

/**
 * Dynamic-content hiding. Playwright 1.62's toHaveScreenshot `mask` option
 * throws (_channel TypeError), so volatile regions are hidden with CSS
 * instead — same determinism, no version lock.
 */
const HIDE_DYNAMIC_CSS = '.status-pill { visibility: hidden !important; }';

/**
 * Deterministic Brain hologram runtime for the Brain screenshot tests only.
 * The renderer animates from performance.now() and requestAnimationFrame, so
 * two captures of the same page can show different frames. This replaces both
 * with a fixed-step virtual clock: every rAF batch shares one timestamp, the
 * clock advances 16 ms per batch for 120 frames (enough for the easing to
 * settle), then holds at the final timestamp. The canvas keeps drawing the
 * same final frame, so the hologram stays visible without depending on how
 * many real frames ran before the screenshot. Math.random is already seeded
 * by the deterministic fixture; the renderer's dust uses a fixed seed.
 */
const BRAIN_DETERMINISTIC_RUNTIME = () => {
  const STEP_MS = 16;
  const SETTLE_FRAMES = 120;
  const BASE_MS = 1000;
  let virtualNow = BASE_MS;
  let frameCount = 0;
  let queue = [];
  let nextId = 1;
  let flushScheduled = false;
  const cancelled = new Set();
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const state = { settled: false, frames: 0 };
  window.__nxBrainRaf = state;
  try {
    Object.defineProperty(performance, 'now', { configurable: true, value: () => virtualNow });
  } catch (error) {
    try { performance.now = () => virtualNow; } catch (fallbackError) { /* native clock remains */ }
  }
  const schedule = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    nativeRaf(flush);
  };
  const flush = () => {
    flushScheduled = false;
    if (!queue.length) return;
    if (frameCount < SETTLE_FRAMES) frameCount += 1;
    virtualNow = BASE_MS + Math.min(frameCount, SETTLE_FRAMES) * STEP_MS;
    state.frames = frameCount;
    const batch = queue;
    queue = [];
    for (const item of batch) {
      if (cancelled.has(item.id)) { cancelled.delete(item.id); continue; }
      try { item.cb(virtualNow); } catch (error) { window.setTimeout(() => { throw error; }, 0); }
    }
    if (frameCount >= SETTLE_FRAMES) {
      state.settled = true;
      queue = [];
      return;
    }
    if (queue.length) schedule();
  };
  window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    if (state.settled) return id;
    queue.push({ id, cb: callback });
    schedule();
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    const index = queue.findIndex((item) => item.id === id);
    if (index !== -1) queue.splice(index, 1);
    else cancelled.add(id);
  };
};

/** Long-content seed: exercises overflow text paths without breaking layout. */
const LONG_CONTENT_SEED = {
  long_goals_v1: [
    { id: 'g-long', name: 'Save for a down payment on a small apartment with a skylight and a very long balcony overlooking the courtyard garden', current: 12500, target: 60000, unit: 'EUR', direction: 'up', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'g-short', name: 'Muscle-up', current: 3, target: 10, unit: 'reps', direction: 'up', createdAt: '2026-01-02T00:00:00.000Z' },
  ],
  grind_log_v1: { logs: [{ name: 'Refactored the entire sync layer while documenting every edge case found along the way', xp: 40, cat: 'code', date: '2026-03-15', ts: 1773567000000 }] },
};

/** Rich seeded state for "populated dashboard" component shots. */
const SEEDED_SEED = {
  ...LONG_CONTENT_SEED,
  grind_log_v1: {
    logs: [
      { name: 'Deep work', xp: 120, cat: 'focus', date: '2026-03-15', ts: 1773567000000 },
      { name: 'Gym Workout', xp: 50, cat: 'fitness', date: '2026-03-14', ts: 1773480600000 },
      { name: 'Study session', xp: 80, cat: 'study', date: '2026-03-13', ts: 1773394200000 },
      { name: 'Blog post', xp: 60, cat: 'content', date: '2026-03-12', ts: 1773307800000 },
    ],
  },
  ibrahim_gym_done: { '2026-03-14': 1, '2026-03-12': 1 },
  wellness: { habits: [] },
  'wellness:habits': [
    { id: 'h-water', icon: '💧', name: 'Water' },
    { id: 'h-read', icon: '📖', name: 'Read' },
  ],
  'wellness:done:2026-03-15': ['h-water'],
  'wellness:done:2026-03-14': ['h-water', 'h-read'],
};

test.describe('visual — full pages', () => {
  test.use({ viewport: VIEWPORTS.desktop });

  const freezeForShot = async (page) => {
    await page.addStyleTag({ content: FREEZE_CSS });
    await page.evaluate(async () => {
      await document.fonts.ready;
      // The Brain deterministic runtime stops its rAF queue once the virtual
      // clock settles, so only use rAF here when the queue is still running.
      if (window.__nxBrainRaf && window.__nxBrainRaf.settled) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      } else {
        await Promise.race([
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          new Promise((resolve) => setTimeout(resolve, 500)),
        ]);
      }
      await Promise.race([
        Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    });
  };

  const shot = async ({ page }, url, name, extraHide = []) => {
    const isBrain = name.startsWith('page-brain-');
    const isCalisthenics = name.startsWith('page-calisthenics-');
    if (isBrain) await page.addInitScript(BRAIN_DETERMINISTIC_RUNTIME);
    await openPage({ page }, url);
    if (isBrain) {
      await page.waitForFunction(() => window.__nxBrainRaf && window.__nxBrainRaf.settled === true, null, { timeout: 10_000, polling: 50 });
    }
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus?.() ?? 'synced')).toBe('synced');
    if (isCalisthenics) {
      // Wait for cloud hydration and skill-node enhancement before freezing, so
      // the current ladder node's entrance animation is mounted and finishes at
      // its final transform instead of being caught mid-run.
      await page.waitForLoadState('networkidle');
      await page.waitForFunction(() => {
        const nodes = [...document.querySelectorAll('.ladder-step, .ladder-dot')];
        return nodes.length > 0 && nodes.every((node) => node.classList.contains('nx-skill-node'));
      });
      // Wait for the ladder-node entrance animations to finish naturally, without
      // removing any class, so the current node is in its real settled state.
      await page.evaluate(async () => {
        const nodes = [...document.querySelectorAll('.ladder-step, .ladder-dot')].filter((node) => node.classList.contains('nx-skill-node'));
        const animations = nodes.flatMap((node) => node.getAnimations());
        await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
      });
    }
    await page.addStyleTag({ content: `${HIDE_DYNAMIC_CSS}${extraHide.map((sel) => ` ${sel} { visibility: hidden !important; }`).join('')}` });
    await freezeForShot(page);
    await expect(page).toHaveScreenshot(`${name}.png`, {
      fullPage: false,
      maxDiffPixelRatio: 0.01,
    });
  };

  for (const theme of THEMES) {
    test.describe(`pages — ${theme.key}`, () => {
      test.use({ det: { storage: { 'nexus-theme': theme.key } } });

      for (const pageInfo of MATRIX_PAGES) {
        test(`${pageInfo.name} — ${theme.key} (desktop)`, async ({ deterministic }) => {
          await shot({ page: deterministic.page }, pageInfo.url, `page-${pageInfo.name}-${theme.key}-desktop`);
        });
      }
    });
  }

  test.describe('pages — mobile viewports', () => {
    for (const theme of THEMES) {
      test.describe(`mobile — ${theme.key}`, () => {
        test.use({ det: { storage: { 'nexus-theme': theme.key } }, viewport: VIEWPORTS.mobile });

        for (const pageInfo of MATRIX_PAGES) {
          test(`${pageInfo.name} — ${theme.key} (mobile)`, async ({ deterministic }) => {
            await shot({ page: deterministic.page }, pageInfo.url, `page-${pageInfo.name}-${theme.key}-mobile`);
          });
        }
      });
    }
  });
});

test.describe('visual — components in isolation', () => {
  test.use({ viewport: VIEWPORTS.desktop });

  const freezeForShot = async (page) => {
    await page.addStyleTag({ content: FREEZE_CSS });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.race([
        Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    });
  };

  test('navbar — each theme', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    for (const theme of THEMES) {
      await switchTheme(page, theme.key);
      await freezeForShot(page);
      await expect(page.locator(SEL.header)).toHaveScreenshot(`component-navbar-${theme.key}.png`, { maxDiffPixelRatio: 0.01 });
    }
  });

  test('theme dropdown — open state', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await page.locator(SEL.themeButton).first().click();
    await page.locator(SEL.themeMenu).first().waitFor({ state: 'visible' });
    await page.mouse.move(0, 0);
    // The union includes the neighboring live sync badge behind the menu.
    await page.addStyleTag({ content: HIDE_DYNAMIC_CSS + '#syncStatusBadge { visibility: hidden !important; }' });
    await freezeForShot(page);
    // The absolutely positioned menu lies outside the control's bounds.
    // Capture the actual menu, not the button or unrelated content beneath it.
    await expect(page.locator(SEL.themeButton).first()).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator(SEL.themeMenu).first()).toHaveScreenshot('component-theme-menu-three-options.png', { maxDiffPixelRatio: 0.01 });
  });

  test('command palette modal — open state', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.keyboard.press('Control+KeyK');
    await page.locator('.nx-command-panel').waitFor({ state: 'visible' });
    await freezeForShot(page);
    await expect(page.locator('.nx-command-backdrop')).toHaveScreenshot('component-command-palette.png', { maxDiffPixelRatio: 0.01 });
    await page.keyboard.press('Escape');
    await expect(page.locator('.nx-command-panel')).toBeHidden();
  });

  test.describe('seeded-state components', () => {
    test.use({ det: { storage: SEEDED_SEED } });

    test('dashboard bento card — seeded data', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/');
      await page.evaluate(() => localStorage.setItem('gym_schedule_v1', JSON.stringify([0, 2, 4, 5])));
      await page.reload();
      await freezeForShot(page);
      const firstCard = page.locator('#athleteTraining');
      await expect(firstCard).toContainText('Push + Core');
      await expect(firstCard).toHaveScreenshot('component-athlete-training-seeded.png', { maxDiffPixelRatio: 0.01 });
    });

    test('grind log — category grid with seeded XP', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/grind');
      await freezeForShot(page);
      await expect(page.locator('#catGrid')).toHaveScreenshot('component-grind-categories.png', { maxDiffPixelRatio: 0.01 });
    });
  });

  test('dashboard goals with long content', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.evaluate((seed) => {
      for (const [key, value] of Object.entries(seed)) {
        localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
      window.dispatchEvent(new Event('storage'));
    }, LONG_CONTENT_SEED);
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('long_goals_v1') || '[]')).length === 2);
    await freezeForShot(page);
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    const goalsCard = page.locator('#goals-section, .c-goals').first();
    await expect(goalsCard).toHaveScreenshot('component-goals-long-content.png', { maxDiffPixelRatio: 0.01 });
  });

  test('gym tracker — exercise list rows', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    // The recovery-day card holds the exercise list for the next session; make
    // today a training day so the list renders (the redesign hides it on rest days).
    await page.evaluate(() => localStorage.setItem('gym_schedule_v1', JSON.stringify([0, 2, 4, 5])));
    await page.reload({ waitUntil: 'load' });
    await freezeForShot(page);
    const list = page.locator('#exerciseList');
    await expect(list).toHaveScreenshot('component-gym-exercise-list.png', { maxDiffPixelRatio: 0.01 });
  });

  test('skills progression — panel and tabs', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/skills');
    await freezeForShot(page);
    await expect(page.locator('#skillPanel')).toHaveScreenshot('component-skills-panel.png', { maxDiffPixelRatio: 0.01 });
  });

  test('offline page — card', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/offline.html');
    await freezeForShot(page);
    await expect(page.locator('.offline-card')).toHaveScreenshot('component-offline-card.png', { maxDiffPixelRatio: 0.01 });
  });
});
