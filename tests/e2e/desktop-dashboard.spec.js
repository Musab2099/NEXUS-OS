/**
 * Desktop dashboard layout — chromium-desktop only.
 *
 * Covers the NEXUS 2.0 dashboard grid at >= 1024px:
 *   - full-page snapshots at 1440x900 and 1920x1080 (rows 2-4 included)
 *   - layout assertions at 1024, 1280, 1440 and 1920:
 *     greeting + quick actions share row 1; pulse + today column (day ring,
 *     week strip) share the primary block; secondary rows place goals, grind,
 *     gym, wellness, calisthenics and brain; More stats is full width and
 *     collapsed; no overlaps, no horizontal scroll, every card >= 220px.
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import { FREEZE_CSS } from '../helpers/index.js';

const DESKTOP_ONLY = 'chromium-desktop';

test.beforeEach(async ({}, testInfo) => {
  test.skip(
    testInfo.project.name !== DESKTOP_ONLY,
    'desktop dashboard specs run on chromium-desktop only — mobile and WebKit projects cover their own matrices'
  );
});

test.describe('desktop dashboard — full page', () => {
  test.use({ det: { storage: { 'nexus-theme': 'midnight' } } });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`dashboard full page — ${size.width}x${size.height} midnight`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize(size);
      await openPage({ page }, '/');
      // Wait for the real shell state before capturing: the rail class, the
      // desktop shell controller, the fixed rail and the first-paint loading
      // class must all be settled so the screenshot cannot catch the page
      // before the desktop stylesheet/layout state is applied.
      await expect(page.locator('html')).toHaveClass(/nx-desktop-shell/);
      await expect.poll(() => page.evaluate(() => !!window.NexusDesktopShell?.initialized?.())).toBe(true);
      await expect.poll(() => page.evaluate(() => {
        const header = document.querySelector('header.navbar[data-navbar]');
        return header ? getComputedStyle(header).position : null;
      })).toBe('fixed');
      await expect.poll(() => page.evaluate(() => {
        const html = document.documentElement;
        return html.classList.contains('nexus-ready') && !html.classList.contains('js-loading');
      })).toBe(true);
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
      await page.addStyleTag({ content: FREEZE_CSS });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
      });
      await expect(page).toHaveScreenshot(`dashboard-desktop-full-${size.width}x${size.height}-midnight.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0.01,
      });
    });
  }
});

test.describe('desktop dashboard — layout assertions', () => {
  const WIDTHS = [1024, 1280, 1440, 1920];
  const TOP_LEVEL = [
    '.greeting',
    '.quick-actions',
    '.week-strip',
    '.c-ring',
    '.c-pulse',
    '.c-goals',
    '.c-grind',
    '.c-gym',
    '.c-wellness',
    '.c-calisthenics',
    '.c-brain',
    '.more-stats',
  ];
  const COLLAPSED = ['.c-streak', '.c-facescan', '.c-skills', '.c-stat', '#ltgCard'];

  for (const width of WIDTHS) {
    test(`dashboard grid layout at ${width}px`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize({ width, height: 900 });
      await openPage({ page }, '/');
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

      // Let finite entrance animations on the measured cards finish before
      // reading rectangles. Infinite ambient loops are skipped so this cannot hang.
      await page.evaluate(async () => {
        const layout = document.querySelector('main.dash-layout');
        if (!layout) return;
        const pending = document.getAnimations().filter((animation) => {
          const target = animation.effect?.target;
          if (!target || !(target === layout || layout.contains(target))) return false;
          const timing = animation.effect.getComputedTiming();
          return timing.iterations !== Infinity && Number.isFinite(timing.endTime);
        });
        await Promise.all(pending.map((animation) => animation.finished.catch(() => undefined)));
      });

      const result = await page.evaluate(({ topLevel, collapsed }) => {
        const doc = document.documentElement;
        const body = document.body;
        const layout = document.querySelector('main.dash-layout');
        const rectOf = (el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height, right: r.right, bottom: r.bottom + window.scrollY };
        };
        const isVisible = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
        };
        const cards = [...layout.children].map((el) => {
          const r = rectOf(el);
          return {
            cls: el.id || [...el.classList].find((c) => c.startsWith('c-')) || el.className,
            ...r,
            visible: isVisible(el),
          };
        });
        const expected = topLevel.map((sel) => {
          const el = layout.querySelector(sel);
          return { sel, found: !!el, visible: isVisible(el), rect: el ? rectOf(el) : null };
        });
        const collapsedState = collapsed.map((sel) => {
          const el = layout.querySelector(sel);
          return { sel, found: !!el, visible: isVisible(el) };
        });
        const overlaps = [];
        const visibleCards = cards.filter((c) => c.visible);
        for (let i = 0; i < visibleCards.length; i += 1) {
          for (let j = i + 1; j < visibleCards.length; j += 1) {
            const a = visibleCards[i];
            const b = visibleCards[j];
            const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
            if (overlapX > 1 && overlapY > 1) overlaps.push(`${a.cls} ∩ ${b.cls} (${Math.round(overlapX)}x${Math.round(overlapY)})`);
          }
        }
        const topLevelCards = [...layout.querySelectorAll(':scope > article.card')].map((el) => ({
          cls: [...el.classList].find((c) => c.startsWith('c-')) || el.id,
          ...rectOf(el),
        }));
        return {
          overflowX: Math.max(doc.scrollWidth - doc.clientWidth, body.scrollWidth - body.clientWidth),
          cards,
          expected,
          collapsed: collapsedState,
          overlaps,
          topLevelCards,
          layout: rectOf(layout),
        };
      }, { topLevel: TOP_LEVEL, collapsed: COLLAPSED });

      const rect = (sel) => result.expected.find((e) => e.sel === sel)?.rect;
      const delta = (a, b, axis) => Math.abs(a[axis] - b[axis]);

      expect(result.overflowX, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
      for (const card of result.expected) {
        expect(card.found, `${card.sel} exists at ${width}px`).toBe(true);
        expect(card.visible, `${card.sel} is visible at ${width}px`).toBe(true);
      }
      for (const card of result.collapsed) {
        expect(card.found, `${card.sel} exists inside More stats at ${width}px`).toBe(true);
        expect(card.visible, `${card.sel} stays collapsed until More stats opens at ${width}px`).toBe(false);
      }
      expect(result.overlaps, `card overlaps at ${width}px`).toEqual([]);

      const greeting = rect('.greeting');
      const quick = rect('.quick-actions');
      const centerY = (r) => r.y + r.height / 2;
      expect(Math.abs(centerY(greeting) - centerY(quick)), `greeting + quick actions share row 1 centerline at ${width}px`).toBeLessThanOrEqual(2);
      expect(quick.x, `quick actions sit right of greeting at ${width}px`).toBeGreaterThanOrEqual(greeting.right - 1);
      expect(quick.y, `quick actions overlap greeting row at ${width}px`).toBeLessThan(greeting.bottom);
      expect(greeting.y, `greeting overlaps quick actions row at ${width}px`).toBeLessThan(quick.bottom);

      const pulse = rect('.c-pulse');
      const ring = rect('.c-ring');
      const week = rect('.week-strip');
      expect(delta(pulse, ring, 'y'), `pulse + day ring share a top edge at ${width}px`).toBeLessThanOrEqual(2);
      expect(pulse.x, `pulse is left of day ring at ${width}px`).toBeLessThan(ring.x);
      expect(delta(week, ring, 'x'), `week strip aligns with day ring column at ${width}px`).toBeLessThanOrEqual(2);
      expect(week.y, `week strip sits below day ring at ${width}px`).toBeGreaterThanOrEqual(ring.bottom - 1);
      expect(pulse.bottom, `pulse spans the today column height at ${width}px`).toBeGreaterThanOrEqual(week.bottom - 1);

      const goals = rect('.c-goals');
      const grind = rect('.c-grind');
      const gym = rect('.c-gym');
      const wellness = rect('.c-wellness');
      const cali = rect('.c-calisthenics');
      const brain = rect('.c-brain');
      const more = rect('.more-stats');

      if (width >= 1280) {
        expect(delta(goals, grind, 'y'), `goals + grind share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(delta(grind, gym, 'y'), `grind + gym share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(goals.x, 'goals is left of grind').toBeLessThan(grind.x);
        expect(grind.x, 'grind is left of gym').toBeLessThan(gym.x);

        expect(delta(wellness, cali, 'y'), `wellness + calisthenics share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(delta(cali, brain, 'y'), `calisthenics + brain share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(wellness.x, 'wellness is left of calisthenics').toBeLessThan(cali.x);
        expect(cali.x, 'calisthenics is left of brain').toBeLessThan(brain.x);

        for (const card of result.topLevelCards) {
          expect(card.height, `${card.cls} height at ${width}px`).toBeGreaterThanOrEqual(220);
        }
      } else {
        expect(delta(goals, grind, 'y'), `goals + grind share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(goals.x, 'goals is left of grind').toBeLessThan(grind.x);
        expect(gym.y, `gym moves to its own row at ${width}px`).toBeGreaterThanOrEqual(goals.bottom - 1);
        expect(delta(wellness, cali, 'y'), `wellness + calisthenics share a row at ${width}px`).toBeLessThanOrEqual(2);
        expect(wellness.x, 'wellness is left of calisthenics').toBeLessThan(cali.x);
        expect(brain.y, `brain moves to its own row at ${width}px`).toBeGreaterThanOrEqual(wellness.bottom - 1);
      }

      expect(delta(more, result.layout, 'x'), `More stats spans the grid at ${width}px`).toBeLessThanOrEqual(2);
      expect(more.width, `More stats is full width at ${width}px`).toBeGreaterThanOrEqual(result.layout.width - 2);
      expect(more.y, `More stats sits below the secondary rows at ${width}px`).toBeGreaterThanOrEqual(Math.max(goals.bottom, brain.bottom, gym.bottom) - 1);
    });
  }

  test('More stats opens with the keyboard, persists only on user toggle, and opens from goals', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage({ page }, '/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

    const details = page.locator('#moreStats');
    const summary = details.locator('summary');
    await expect(details).not.toHaveAttribute('open', '');
    await expect(page.locator('#streakList')).toBeHidden();

    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    await expect(details.locator('#streakList')).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nexus_dashboard_more_v1'))).toBe('open');

    await page.keyboard.press('Space');
    await expect(details).not.toHaveAttribute('open', '');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nexus_dashboard_more_v1'))).toBe('closed');

    // Opening from Manage Goals must not write the open preference.
    await page.evaluate(() => localStorage.removeItem('nexus_dashboard_more_v1'));
    await page.locator('#manageGoalsBtn').click();
    await expect(details).toHaveAttribute('open', '');
    await expect(page.locator('#ltgAddBtn')).toBeFocused();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nexus_dashboard_more_v1'))).toBeNull();

    // Reset, then use the empty-state CTA: opens details, modal and focuses the field.
    await page.evaluate(() => {
      const el = document.getElementById('moreStats');
      if (el) el.open = false;
    });
    await page.locator('#goalsCardSub a').click();
    await expect(details).toHaveAttribute('open', '');
    await expect(page.locator('#goalModalBg')).toHaveClass(/show/);
    await expect(page.locator('#goalTitleInput')).toBeFocused();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nexus_dashboard_more_v1'))).toBeNull();
  });
});
