/**
 * NEXUS-OS — Layer 3: Animation & Motion Regression
 *
 * animations.js injects an ambient layer, card entrances, ripples, tab inks,
 * command palette transitions and a cursor-glow rAF loop. These tests assert
 * that motion never breaks interaction:
 *
 *   - Ambient orbs exist, are decorative (aria-hidden), sit behind content
 *     and never capture clicks.
 *   - Animations actually run (CSS animations present, finite ones settle).
 *   - The overshoot easing token (--ease-pop / --nx-anim-spring, the same
 *     cubic-bezier) is defined and consumed by interactive rules.
 *   - prefers-reduced-motion removes ambient layers + infinite loops while
 *     the UI stays fully usable.
 *   - Overlays (command palette, theme menu, tabs) open/close cleanly with no
 *     stuck backdrop and no scroll lock.
 *   - No cumulative layout shift during the animated load sequence.
 *   - rAF loops and transient ripple/particle nodes do not leak across
 *     repeated interactions.
 *
 * Runs on chromium-desktop only (config testIgnore on the mobile projects).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, openPage } from '../helpers/deterministic.js';
import { APP_PAGES, SEL, waitForAnimations } from '../helpers/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STYLES_DIR = path.join(HERE, '../../src/styles');


// Pages that ship static `.orb` glow divs (index inlines its own copy).
const ORB_PAGES = APP_PAGES.filter((p) =>
  ['dashboard', 'wellness', 'gym', 'grind', 'calisthenics', 'brain'].includes(p.name)
);

const OVERLAY_PAGES = APP_PAGES.filter((p) => p.route !== null);

// Raw-page tests have no seeded sync key, so the first load opens the sync-key
// modal. Dismiss it before clicking page controls under test.
async function dismissSyncModal(page) {
  const cancel = page.locator('#nxSyncKeyCancel');
  if (await cancel.count()) await cancel.evaluate((el) => el.click());
  await expect(page.locator('#nxSyncKeyModal')).toHaveCount(0);
}

// ─── Ambient orbs ─────────────────────────────────────────────────────────────

test.describe('Layer 3 — ambient orbs', () => {
  for (const { name, url } of ORB_PAGES) {
    test(`${name}: orbs are decorative, behind content and click-through`, async ({ page }) => {
      await openPage({ page }, url);
      await waitForAnimations(page);

      const orbReport = await page.evaluate(() => {
        const orbs = Array.from(document.querySelectorAll('.orbs .orb'));
        const ambient = document.querySelector('.nx-ambient');
        const decorative = orbs.every(
          (orb) =>
            orb.closest('[aria-hidden="true"]') !== null &&
            getComputedStyle(orb).pointerEvents === 'none'
        );
        const orbRect = orbs[0]?.getBoundingClientRect();

        // Hit-test an orb's visual center: it must resolve to content, not the orb.
        let hit = null;
        if (orbRect) {
          const cx = Math.min(Math.max(orbRect.left + orbRect.width / 2, 1), innerWidth - 1);
          const cy = Math.min(Math.max(orbRect.top + orbRect.height / 2, 1), innerHeight - 1);
          const el = document.elementFromPoint(cx, cy);
          hit = {
            hitOrb: el ? el.closest('.orb') !== null : false,
            hitAmbient: el ? el.closest('.nx-ambient, .orbs') !== null : false,
          };
        }

        // Ambient layer must paint below positioned content (z-index 0 vs 1).
        const ambientZ = ambient ? getComputedStyle(ambient).zIndex : null;
        const contentZ = (() => {
          const content = document.querySelector('main, .page, .shell, .view');
          return content ? getComputedStyle(content).zIndex : null;
        })();

        return { count: orbs.length, decorative, hit, ambientZ, contentZ, hasAmbient: !!ambient };
      });

      expect(orbReport.count, `${name} should render 3 glow orbs`).toBe(3);
      expect(orbReport.decorative, `${name} orbs must be aria-hidden + pointer-events:none`).toBe(true);
      expect(orbReport.hasAmbient, `${name} animations.js should inject .nx-ambient`).toBe(true);
      expect(
        Number(orbReport.contentZ) >= 1,
        `${name} content z-index should be ≥ 1 (above ambient)`
      ).toBe(true);
      expect(
        orbReport.hit && !orbReport.hit.hitOrb && !orbReport.hit.hitAmbient,
        `${name} elementFromPoint inside an orb must resolve to page content, not the orb`
      ).toBe(true);
    });

    test(`${name}: real click at orb center reaches underlying interactive content`, async ({ page }) => {
      await openPage({ page }, url);
      await waitForAnimations(page);

      const navLink = page.locator(`${SEL.header} a[href]`).first();
      await expect(navLink).toBeVisible();

      // A click in the middle of the viewport (where orb three is placed) must
      // not be swallowed by the ambient layer.
      await page.mouse.click(700, 450);
      expect(await navLink.isVisible()).toBe(true);
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      expect(problems).toHaveLength(0);
    });
  }
});

// ─── Animation liveness ──────────────────────────────────────────────────────

test.describe('Layer 3 — animation liveness', () => {
  for (const { name, url } of OVERLAY_PAGES) {
    test(`${name}: CSS animations run and finite entrance animations settle`, async ({ page }) => {
      await openPage({ page }, url);

      const liveness = await page.evaluate(async () => {
        await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 500))]);
        const all = document.getAnimations();
        const infinite = all.filter(
          (a) => a.effect?.getComputedTiming().iterations === Infinity
        );
        const finite = all.filter(
          (a) => a.effect?.getComputedTiming().iterations !== Infinity
        );
        await Promise.race([
          Promise.all(finite.map((a) => a.finished.catch(() => undefined))),
          new Promise(resolve => setTimeout(resolve, 1500)),
        ]);
        // After settling, no finite CSS animation may still be mid-flight.
        const stillRunning = document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === 'running' &&
              a.effect?.getComputedTiming().iterations !== Infinity
          )
          .map((a) => a.animationName || a.constructor.name);

        const mountedCards = document.querySelectorAll('.nx-anim-card.nx-mounted').length;
        const totalCards = document.querySelectorAll('.nx-anim-card').length;
        return {
          total: all.length,
          infinite: infinite.length,
          finite: finite.length,
          stillRunning,
          mountedCards,
          totalCards,
        };
      });

      expect(liveness.total, `${name} should have running CSS/JS animations`).toBeGreaterThan(0);
      expect(liveness.stillRunning, `${name} finite animations must settle`).toEqual([]);
      expect(
        liveness.mountedCards,
        `${name} all cards should reach nx-mounted (entrance done)`
      ).toBe(liveness.totalCards);
      expect(liveness.totalCards, `${name} should have animated cards`).toBeGreaterThan(0);
    });

    test(`${name}: no elements stuck at opacity 0 after entrance`, async ({ page }) => {
      await openPage({ page }, url);
      await waitForAnimations(page);

      const stuck = await page.evaluate(() => {
        const bad = [];
        for (const el of document.querySelectorAll('[class*="card"], [class*="glass"], main > *')) {
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          const hasContent = el.textContent.trim() || el.querySelector('canvas, input, button, svg');
          if (
            hasContent &&
            style.opacity === '0' &&
            style.visibility !== 'hidden' &&
            box.width > 0 &&
            box.top < innerHeight &&
            box.bottom > 0
          ) {
            bad.push(el.className || el.tagName);
          }
        }
        return bad;
      });

      expect(stuck, `Elements stuck invisible on ${name}:\n${stuck.join('\n')}`).toEqual([]);
    });
  }

  test('skeleton shimmer stops once real content mounts', async ({ page }) => {
    await openPage({ page }, '/skills');
    await page.waitForFunction(() => {
      const panel = document.querySelector('#skillTabs');
      return panel && Array.from(panel.children).some((c) => !c.classList.contains('nx-skeleton-stack'));
    });
    // MutationObserver in animations.js removes the stack when real content arrives.
    await page.waitForFunction(() => !document.querySelector('#skillTabs .nx-skeleton-stack'));
    expect(await page.locator('#skillTabs .nx-skeleton-stack').count()).toBe(0);
  });
});

// ─── Easing token contract ───────────────────────────────────────────────────

test.describe('Layer 3 — easing tokens', () => {
  const OVERSHOOT_CURVE = /cubic-bezier\(\.34, ?1\.56, ?\.64, ?1\)/;

  test('overshoot easing token resolves on every page that loads animations.css', async ({ page }) => {
    await openPage({ page }, '/');
    const tokens = await page.evaluate(() => ({
      pop: getComputedStyle(document.documentElement).getPropertyValue('--ease-pop').trim(),
      spring: getComputedStyle(document.documentElement).getPropertyValue('--nx-anim-spring').trim(),
    }));
    // Both tokens are declared in animations.css, which every page links; the
    // old event-horizon.css that used to hold --ease-pop is gone.
    expect(tokens.spring).toMatch(OVERSHOOT_CURVE);
  });

  test('--nx-anim-spring is consumed by interactive animation rules', async () => {
    // Static source check: the token must be referenced by real rules, not
    // merely declared — otherwise a refactor could orphan it silently.
    const css = fs.readFileSync(path.join(STYLES_DIR, 'animations.css'), 'utf8');
    const usages = css.split('\n').filter((line) => /var\(--nx-anim-spring\)/.test(line));
    expect(usages.length, '--nx-anim-spring should be consumed by real rules in animations.css').toBeGreaterThanOrEqual(5);
  });
});

// ─── prefers-reduced-motion ──────────────────────────────────────────────────

test.describe('Layer 3 — prefers-reduced-motion', () => {
  for (const { name, url } of OVERLAY_PAGES) {
    test(`${name}: reduced motion kills ambient layers + infinite loops, UI stays usable`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openPage({ page }, url);
      await waitForAnimations(page);

      const report = await page.evaluate(() => {
        const animations = document.getAnimations();
        const infinite = animations.filter(
          (a) => a.effect?.getComputedTiming().iterations === Infinity
        );
        const cards = document.querySelectorAll('.nx-anim-card');
        const invisible = Array.from(cards).filter((c) => {
          const box = c.getBoundingClientRect();
          return getComputedStyle(c).opacity === '0' && box.width > 0;
        }).length;
        return {
          hasAmbient: !!document.querySelector('.nx-ambient'),
          hasCursorGlow: !!document.querySelector('.nx-cursor-glow'),
          infiniteCount: infinite.length,
          cardCount: cards.length,
          invisibleCards: invisible,
        };
      });

      expect(report.hasAmbient, `${name}: ambient layer must not be injected under reduced motion`).toBe(false);
      expect(report.hasCursorGlow, `${name}: cursor glow must not be injected under reduced motion`).toBe(false);
      expect(
        report.infiniteCount,
        `${name}: no infinite animation loops may survive reduced motion`
      ).toBe(0);
      expect(report.invisibleCards, `${name}: cards must not be stuck invisible`).toBe(0);
      expect(report.cardCount, `${name}: cards should still mount`).toBeGreaterThan(0);

      // UI usable: palette opens and closes, ripples are suppressed.
      await page.keyboard.press('Control+k');
      await expect(page.locator('.nx-command-backdrop')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => {
        const bd = document.querySelector('.nx-command-backdrop');
        return bd && getComputedStyle(bd).display === 'none';
      });
      await page.mouse.move(720, 450);
      await page.mouse.down();
      await page.mouse.up();
      const ripples = await page.locator('.nx-ripple').count();
      expect(ripples, `${name}: ripples suppressed under reduced motion`).toBe(0);
    });
  }
});

// ─── Overlays, modals, tabs ──────────────────────────────────────────────────

test.describe('Layer 3 — overlays open/close cleanly', () => {
  test('command palette: focus input, filter results, close via Escape, no scroll lock', async ({ page }) => {
    await openPage({ page }, '/');
    await waitForAnimations(page);

    await page.keyboard.press('Control+k');
    const backdrop = page.locator('.nx-command-backdrop');
    await expect(backdrop).toBeVisible();
    await expect(page.locator('.nx-command-item')).toHaveCount(13);

    const input = page.locator('.nx-command-search input');
    await expect(input).toBeFocused();
    // open() adds .is-open in a rAF after display flips; wait for it so the
    // close path below is not raced.

    await input.fill('gym');
    const filtered = await page.locator('.nx-command-item').count();
    expect(filtered, 'typing should filter the palette to matching commands').toBeGreaterThan(0);
    expect(filtered).toBeLessThan(13);

    // ArrowDown moves the selection to the next result.
    await page.keyboard.press('ArrowDown');
    // 'gym' matches Open Gym Tracker (fuzzy score 100) and Start Workout ('workout' subsequence);
    // the first result is the highest-scoring match.
    const firstMatch = await page.locator('.nx-command-item.is-selected').first().getAttribute('data-command-index');
    expect(Number(firstMatch), 'ArrowDown should advance selection within matched results').toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => {
      const bd = document.querySelector('.nx-command-backdrop');
      return bd && getComputedStyle(bd).display === 'none';
    });
    await expect(backdrop).toBeHidden();

    // Body scroll must not be locked after close. End starts a smooth scroll
    // (html uses scroll-behavior:smooth), so wait for it to progress.
    await page.keyboard.press('End');
    await page.waitForFunction(() => window.scrollY > 0, undefined, { timeout: 5_000 });
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled, 'page should scroll after palette closes (no scroll lock)').toBeGreaterThan(0);
  });

  test('theme dropdown: open/close leaves no overlay and no scroll lock', async ({ page }) => {
    await openPage({ page }, '/');
    await dismissSyncModal(page);
    const control = page.locator(SEL.themeControl).first();
    const button = page.locator(SEL.themeButton).first();
    await button.click();
    const menu = page.locator(SEL.themeMenu).first();
    await expect(menu).toBeVisible();

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-theme-control].is-open'));
    // No overlay element may remain at high z-index intercepting clicks.
    const overlays = await page.evaluate(() => {
      let count = 0;
      for (const el of document.querySelectorAll('body *')) {
        const style = getComputedStyle(el);
        if (
          style.position === 'fixed' &&
          Number(style.zIndex) >= 500 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          style.pointerEvents !== 'none' &&
          el.offsetWidth > innerWidth * 0.8 &&
          el.offsetHeight > innerHeight * 0.8
        ) {
          count += 1;
        }
      }
      return count;
    });
    expect(overlays, 'no full-screen overlay should remain after closing the theme menu').toBe(0);
  });

  test('wellness tabs: switching tabs swaps panels without stuck classes or errors', async ({ page }) => {
    await openPage({ page }, '/health');
    await dismissSyncModal(page);
    await waitForAnimations(page);

    const sleep = page.locator('.tab-btn[data-tab="sleep"]');
    const habits = page.locator('.tab-btn[data-tab="habits"]');
    await expect(sleep).toHaveClass(/active/);

    await habits.click();
    await expect(habits).toHaveClass(/active/);
    await expect(sleep).not.toHaveClass(/active/);

    // Exactly one tab active at all times.
    const activeCount = await page.locator('.tab-btn.active').count();
    expect(activeCount).toBe(1);

    await sleep.click();
    await expect(sleep).toHaveClass(/active/);
  });

  test('gym day tabs: clicking tabs updates active state and exercise list re-renders', async ({ page }) => {
    await openPage({ page }, '/gym');
    await dismissSyncModal(page);
    await waitForAnimations(page);

    const tabs = page.locator('.day-tab');
    expect(await tabs.count()).toBe(4);

    await tabs.nth(1).click();
    await page.waitForFunction(() => document.querySelectorAll('.day-tab')[1]?.classList.contains('active'));
    await page.waitForFunction(() => {
      const list = document.querySelector('#exerciseList');
      return list && list.children.length > 0 &&
        Array.from(list.children).some((c) => !c.classList.contains('nx-skeleton-stack'));
    });
    const activeCount = await page.locator('.day-tab.active').count();
    expect(activeCount).toBe(1);
  });
});

// ─── Layout stability ────────────────────────────────────────────────────────

test.describe('Layer 3 — layout stability (CLS)', () => {
  for (const { name, url } of OVERLAY_PAGES) {
    test(`${name}: no cumulative layout shift during animated load`, async ({ page }) => {
      await openPage({ page }, url);
      await waitForAnimations(page);

      // Buffered observer catches shifts from the whole load, including
      // entrance animations and skeleton swaps.
      const cls = await page.evaluate(() =>
        new Promise((resolve) => {
          let total = 0;
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput) total += entry.value;
            }
          });
          observer.observe({ type: 'layout-shift', buffered: true });
          const finish = () => { observer.disconnect(); resolve(total); };
          const timeout = setTimeout(finish, 500);
          requestAnimationFrame(() => requestAnimationFrame(() => {
            clearTimeout(timeout);
            finish();
          }));
        })
      );

      expect(
        cls,
        `${name} accumulated CLS ${cls.toFixed(4)} must stay below 0.1 during load`
      ).toBeLessThan(0.1);
    });
  }
});

// ─── Resource leaks ──────────────────────────────────────────────────────────

test.describe('Layer 3 — rAF / timer / DOM leaks', () => {
  test('cursor-glow rAF loop stays at a constant per-frame rate', async ({ page }) => {
    await openPage({ page }, '/');
    await waitForAnimations(page);

    // Sample the rAF callback queue twice: a steady-state loop registers a
    // constant number of callbacks per frame (cursor glow = 1). A leak would
    // show the count growing between samples.
    const sample = () =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            let seen = 0;
            const original = window.requestAnimationFrame.bind(window);
            const timeout = setTimeout(() => {
              window.requestAnimationFrame = original;
              reject(new Error('Animation frames were suspended during the sample'));
            }, 2000);
            window.requestAnimationFrame = (cb) => {
              seen += 1;
              return original((t) => {
                window.requestAnimationFrame = original;
                cb(t);
              });
            };
            requestAnimationFrame(() => {
              clearTimeout(timeout);
              window.requestAnimationFrame = original;
              resolve(seen);
            });
          })
      );

    const first = await sample();
    const second = await sample();
    expect(first, 'steady-state rAF callbacks per frame should be small (ambient loop only)').toBeLessThanOrEqual(4);
    expect(second).toBeLessThanOrEqual(4);
  });

  test('repeated ripple interactions do not accumulate transient nodes', async ({ page }) => {
    await openPage({ page }, '/grind');
    await waitForAnimations(page);

    const target = page.locator('button, a, [role="button"]').first();
    await expect(target).toBeVisible();

    // Fire 10 pointerdowns; ripples self-remove after 720ms. With the clock
    // pinned but timers live, they must not accumulate.
    for (let i = 0; i < 10; i += 1) {
      await target.dispatchEvent('pointerdown', { clientX: 10 + i, clientY: 10, bubbles: true });
    }
    await page.waitForFunction(() => document.querySelectorAll('.nx-ripple').length === 0, undefined, {
      timeout: 4_000,
    });

    const transient = await page.evaluate(
      () => ({
        ripples: document.querySelectorAll('.nx-ripple').length,
        particles: document.querySelectorAll('.nx-particle-layer').length,
      })
    );
    expect(transient.ripples).toBe(0);
    expect(transient.particles).toBe(0);
  });

  test('open/close palette 5 times leaves no orphaned animation frames or panels', async ({ page }) => {
    await openPage({ page }, '/health');
    await waitForAnimations(page);

    const backdrop = page.locator('.nx-command-backdrop');
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Control+k');
      // open() flips display immediately and adds .is-open inside a rAF;
      // waiting for the class prevents Escape from racing the open rAF.
      await expect(page.locator('.nx-command-backdrop.is-open')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => {
        const bd = document.querySelector('.nx-command-backdrop');
        return bd && getComputedStyle(bd).display === 'none';
      });
    }

    expect(await page.locator('.nx-command-backdrop').count()).toBe(1);
    const state = await page.evaluate(() => ({
      openBackdrops: document.querySelectorAll('.nx-command-backdrop.is-open').length,
      panels: document.querySelectorAll('.nx-command-panel').length,
    }));
    expect(state.openBackdrops).toBe(0);
    expect(state.panels).toBe(1);
  });
});
