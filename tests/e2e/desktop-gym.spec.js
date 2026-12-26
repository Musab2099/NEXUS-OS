/**
 * Desktop gym — chromium-desktop only.
 *
 * Covers the NEXUS 2.0 two-pane gym layout at >= 1024px:
 *   - layout assertions at 1024, 1280, 1440, 1920: panes side by side,
 *     no horizontal overflow, no overlapping blocks, expected regions visible
 *   - active workout panel: bounded height, internal scroll, sticky
 *     Finish/rest-timer bar stays inside the viewport, focus moves in and returns
 *   - full-page snapshots in midnight at 1440x900 and 1920x1080 (new baselines)
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { FREEZE_CSS } from '../helpers/index.js';

const DESKTOP_ONLY = 'chromium-desktop';

test.beforeEach(async ({}, testInfo) => {
  test.skip(
    testInfo.project.name !== DESKTOP_ONLY,
    'desktop gym specs run on chromium-desktop only — mobile and WebKit projects cover their own matrices'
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

async function makeTodayTraining(page) {
  await page.evaluate(() => localStorage.setItem('gym_schedule_v1', JSON.stringify([0, 2, 4, 5])));
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('#startWorkout')).toBeVisible();
}

test.describe('desktop gym — full page', () => {
  test.use({ det: { storage: { 'nexus-theme': 'midnight' } } });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`gym full page — ${size.width}x${size.height} midnight`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize(size);
      await openPage({ page }, '/gym');
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
      await freezeForShot(page);
      await expect(page).toHaveScreenshot(`gym-desktop-full-${size.width}x${size.height}-midnight.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0.01,
      });
    });
  }
});

test.describe('desktop gym — layout assertions', () => {
  for (const width of [1024, 1280, 1440, 1920]) {
    test(`gym two-pane layout at ${width}px`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize({ width, height: 900 });
      await openPage({ page }, '/gym');
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

      const result = await page.evaluate(() => {
        const rectOf = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            x: r.x, y: r.y, width: r.width, height: r.height,
            right: r.right, bottom: r.bottom,
            visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden',
          };
        };
        const left = document.querySelector('.gym-pane-left');
        const right = document.querySelector('.gym-pane-right');
        const expectedSelectors = ['.gym-header', '.week-card', '#weekStrip', '#todayCard', '.secondary-section', '#openSettings'];
        const expected = expectedSelectors.map((sel) => {
          const el = document.querySelector(`main ${sel}`);
          return el ? { sel, ...rectOf(el) } : { sel, visible: false };
        });
        const blocks = [...document.querySelectorAll('main .gym-header, main .week-card, main #todayCard, main .secondary-section, main .gym-details')]
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => ({ name: el.id || el.className, ...rectOf(el) }));
        const overlaps = [];
        for (let i = 0; i < blocks.length; i += 1) {
          for (let j = i + 1; j < blocks.length; j += 1) {
            const a = blocks[i];
            const b = blocks[j];
            const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
            const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
            if (ox > 1 && oy > 1) overlaps.push(`${a.name} ∩ ${b.name} (${Math.round(ox)}x${Math.round(oy)})`);
          }
        }
        return {
          overflowX: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            document.body.scrollWidth - document.body.clientWidth
          ),
          left: left ? rectOf(left) : null,
          right: right ? rectOf(right) : null,
          expected,
          overlaps,
        };
      });

      expect(result.overflowX, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
      expect(result.left, 'left pane exists').not.toBeNull();
      expect(result.right, 'right pane exists').not.toBeNull();
      expect(result.left.visible, 'left pane is visible').toBe(true);
      expect(result.right.visible, 'right pane is visible').toBe(true);
      // Side by side: right pane starts after the left pane ends and both start at the top.
      expect(result.right.x, `right pane is to the right of left pane at ${width}px`)
        .toBeGreaterThanOrEqual(result.left.right);
      expect(Math.abs(result.left.y - result.right.y), `panes share a top edge at ${width}px`).toBeLessThanOrEqual(1);
      for (const item of result.expected) {
        expect(item.visible, `${item.sel} is visible at ${width}px`).toBe(true);
      }
      expect(result.overlaps, `overlapping blocks at ${width}px`).toEqual([]);
    });
  }
});

test.describe('desktop gym — active workout panel', () => {
  for (const size of [
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`sticky bar and bounded panel at ${size.width}x${size.height}`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize(size);
      await openPage({ page }, '/gym');
      await makeTodayTraining(page);

      await page.locator('#startWorkout').click();
      await expect(page.locator('#activeWorkout')).toBeVisible();
      await expect(page.locator('.sticky-workout-bar')).toBeVisible();

      const first = await page.evaluate(() => {
        const panel = document.getElementById('activeWorkout');
        const bar = panel.querySelector('.sticky-workout-bar');
        const pr = panel.getBoundingClientRect();
        const br = bar.getBoundingClientRect();
        return {
          focused: document.activeElement?.id,
          panelTop: pr.top,
          panelBottom: pr.bottom,
          panelClientHeight: panel.clientHeight,
          panelScrollHeight: panel.scrollHeight,
          barTop: br.top,
          barBottom: br.bottom,
          barPosition: getComputedStyle(bar).position,
          viewportHeight: window.innerHeight,
        };
      });

      expect(first.focused, 'focus moves into the active workout panel on open').toBe('activeWorkout');
      expect(first.panelBottom, 'panel stays inside the viewport').toBeLessThanOrEqual(first.viewportHeight + 1);
      expect(first.panelClientHeight, 'panel height is bounded by the viewport').toBeLessThanOrEqual(first.viewportHeight - 100);
      expect(first.panelScrollHeight, 'panel scrolls internally').toBeGreaterThan(first.panelClientHeight);
      expect(first.barPosition).toBe('sticky');
      expect(first.barTop).toBeGreaterThanOrEqual(0);
      expect(first.barBottom).toBeLessThanOrEqual(first.viewportHeight + 1);

      await page.evaluate(() => {
        const panel = document.getElementById('activeWorkout');
        panel.scrollTop = panel.scrollHeight;
      });
      await expect.poll(() => page.evaluate(() => document.getElementById('activeWorkout').scrollTop)).toBeGreaterThan(0);

      const after = await page.evaluate(() => {
        const panel = document.getElementById('activeWorkout');
        const bar = panel.querySelector('.sticky-workout-bar');
        const pr = panel.getBoundingClientRect();
        const br = bar.getBoundingClientRect();
        return {
          scrollTop: panel.scrollTop,
          panelBottom: pr.bottom,
          barTop: br.top,
          barBottom: br.bottom,
          viewportHeight: window.innerHeight,
        };
      });

      expect(after.scrollTop, 'panel actually scrolled').toBeGreaterThan(0);
      expect(after.barTop, 'sticky bar stays within the viewport after scroll').toBeGreaterThanOrEqual(0);
      expect(after.barBottom, 'sticky bar stays within the viewport after scroll').toBeLessThanOrEqual(after.viewportHeight + 1);
      expect(after.barBottom, 'sticky bar is pinned to the panel bottom').toBeGreaterThanOrEqual(after.panelBottom - 3);
      expect(after.barBottom, 'sticky bar does not leave the panel').toBeLessThanOrEqual(after.panelBottom + 1);
      expect(Math.abs(after.barTop - first.barTop), 'sticky bar does not move while the panel scrolls').toBeLessThanOrEqual(1);

      await page.locator('#minimizeWorkout').click();
      await expect(page.locator('#activeWorkout')).toBeHidden();
      const closed = await page.evaluate(() => {
        const right = document.querySelector('.gym-pane-right').getBoundingClientRect();
        const sec = document.querySelector('.secondary-section').getBoundingClientRect();
        return { focused: document.activeElement?.id, gap: Math.round(sec.top - right.top) };
      });
      expect(closed.focused, 'focus returns to Start/Continue Workout on close').toBe('startWorkout');
      expect(closed.gap, 'no empty panel gap when the workout is closed').toBeLessThanOrEqual(1);
    });
  }
});
