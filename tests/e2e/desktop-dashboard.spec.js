/**
 * Desktop dashboard layout — chromium-desktop only.
 *
 * Covers the NEXUS 2.0 12-column dashboard grid at >= 1024px:
 *   - full-page snapshots at 1440x900 and 1920x1080 (rows 2-4 included)
 *   - layout assertions at 1024, 1280, 1440 and 1920:
 *     no horizontal scroll, hero row shares a top edge, no card overlaps,
 *     all expected cards are visible.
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
  test.use({ det: { storage: { 'nexus-theme': 'nexus-dark' } } });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`dashboard full page — ${size.width}x${size.height} nexus-dark`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize(size);
      await openPage({ page }, '/');
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
      await page.addStyleTag({ content: FREEZE_CSS });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
      });
      await expect(page).toHaveScreenshot(`dashboard-desktop-full-${size.width}x${size.height}-nexus-dark.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0.01,
      });
    });
  }
});

test.describe('desktop dashboard — layout assertions', () => {
  const WIDTHS = [1024, 1280, 1440, 1920];
  const EXPECTED_CARDS = [
    '.c-ring',
    '.c-pulse',
    '.c-goals',
    '.c-streak',
    '.c-calisthenics',
    '.c-grind',
    '.c-wellness',
    '.c-gym',
  ];

  for (const width of WIDTHS) {
    test(`dashboard grid layout at ${width}px`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.setViewportSize({ width, height: 900 });
      await openPage({ page }, '/');
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

      const result = await page.evaluate((selectors) => {
        const doc = document.documentElement;
        const body = document.body;
        const cards = [...document.querySelectorAll('main.bento > *')].map((el) => {
          const r = el.getBoundingClientRect();
          return {
            cls: el.id || [...el.classList].find((c) => c.startsWith('c-')) || el.className,
            x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height,
            visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden',
          };
        });
        const expected = selectors.map((sel) => {
          const el = document.querySelector(`main.bento ${sel}`);
          if (!el) return { sel, found: false, visible: false };
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            sel,
            found: true,
            visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden',
          };
        });
        const overlaps = [];
        for (let i = 0; i < cards.length; i += 1) {
          for (let j = i + 1; j < cards.length; j += 1) {
            const a = cards[i];
            const b = cards[j];
            const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
            if (overlapX > 1 && overlapY > 1) overlaps.push(`${a.cls} ∩ ${b.cls} (${Math.round(overlapX)}x${Math.round(overlapY)})`);
          }
        }
        const ring = cards.find((c) => c.cls === 'c-ring');
        const pulse = cards.find((c) => c.cls === 'c-pulse');
        return {
          overflowX: Math.max(doc.scrollWidth - doc.clientWidth, body.scrollWidth - body.clientWidth),
          cards,
          expected,
          overlaps,
          heroTopDelta: ring && pulse ? Math.abs(ring.y - pulse.y) : null,
        };
      }, EXPECTED_CARDS);

      expect(result.overflowX, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
      for (const card of result.expected) {
        expect(card.found, `${card.sel} exists at ${width}px`).toBe(true);
        expect(card.visible, `${card.sel} is visible at ${width}px`).toBe(true);
      }
      expect(result.overlaps, `card overlaps at ${width}px`).toEqual([]);
      expect(result.heroTopDelta, `hero row (ring + pulse) shares a top edge at ${width}px`).not.toBeNull();
      expect(result.heroTopDelta, `hero row top edge delta at ${width}px`).toBeLessThanOrEqual(1);
    });
  }
});
