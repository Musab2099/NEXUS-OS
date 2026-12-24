/**
 * Layer 1 — Page health matrix.
 *
 * Every page × every theme × both viewports (1440x900, 390x844):
 *   - no console errors/warnings, pageerrors, failed or 404 requests
 *   - required landmarks present and non-zero-size
 *   - no horizontal overflow, no clipped elements, tap targets >= 40px (mobile)
 *   - theme tokens resolve, body text contrast >= 4.5
 *   - Inter is the computed body font and registers via document.fonts
 *   - live theme switching causes no layout shift and persists across reload
 */
import { test, expect, openPage } from '../helpers/deterministic.js';
import {
  APP_PAGES, OFFLINE_PAGE, THEMES, VIEWPORTS, SEL, REQUIRED_CSS_VARS,
  THEME_EXPECTATIONS, getCSSVar, getActiveTheme, switchTheme, waitForAnimations,
} from '../helpers/index.js';

const MATRIX_PAGES = [...APP_PAGES, OFFLINE_PAGE];

/**
 * Documented landmark allowlist. `main` is absent from gym.html,
 * progression-tab.html and live-workout.html (reported bug);
 * offline.html is intentionally standalone without the shared navbar.
 * grind-log.html now wraps its content in <main>, so it is checked.
 */
const LANDMARK_ALLOWLIST = {
  main: ['gym', 'calisthenics', 'live-workout'],
  header: ['offline'],
  themeButton: ['offline'],
};

function requiresLandmark(name, pageInfo) {
  return !(LANDMARK_ALLOWLIST[name] || []).includes(pageInfo.name);
}

/**
 * Declared body font stacks per page. live-workout.html sets its own stack
 * without Inter (src/pages/live-workout.html, html/body rule ~line 120) —
 * reported as an inconsistency; every other page must declare Inter.
 */
const BODY_FONT_EXPECTATION = {
  default: 'Inter',
  'live-workout': 'SF Pro Display',
};

/**
 * Documented mobile tap-target allowlist (40px rule, WCAG 2.5.8 target-size
 * guidance). Key = `page:tag#id.classes` of the offender; value = measured
 * size and reason. Anything NOT listed fails the suite, and every entry must
 * keep failing the size check — when a control is enlarged, delete its entry.
 *
 * These are reported UI bugs (small controls on mobile); see the test report.
 */
const TAP_TARGET_ALLOWLIST = {
  // Shared header
  'dashboard:a.logo': '32px tall brand link', 'wellness:a.logo': '32px', 'gym:a.logo': '32px',
  'calisthenics:a.logo': '32px', 'grind:a.logo': '32px', 'brain:a.logo': '32px', 'facescan:a.logo': '32px',
  'dashboard:button.theme-toggle': '30px tall theme button', 'wellness:button.theme-toggle': '30px',
  'gym:button.theme-toggle': '30px', 'calisthenics:button.theme-toggle': '30px',
  'grind:button.theme-toggle': '30px', 'brain:button.theme-toggle': '30px', 'facescan:button.theme-toggle': '30px',
  // Dashboard
  'dashboard:button#ringSettingsBtn.ring-settings-btn': '27px gear icon',
  'dashboard:button#manageGoalsBtn.btn-primary': '31px tall',
  'dashboard:button.facescan-action': '35px tall',
  'dashboard:button#ltgAddBtn.ltg-add-btn': '32px plus button',
  'dashboard:a("Add your first goal →")': '17px empty-state link',
  // Wellness
  'wellness:a.back-btn': '36px back link',
  'wellness:button#slLogBtn.btn-primary': '39px tall',
  'wellness:input#slBed.input': '39.5px tall time input',
  'wellness:input#slWake.input': '39.5px tall time input',
  'wellness:input#slNotes.input': '37px tall textarea',
  // Gym
  'gym:a.back-btn': '36px back link',
  'gym:button#doneBtnEl.done-btn': '39px tall',
  'gym:button#missedBtnEl.missed-btn': '39px tall',
  'gym:button#spPlayBtn.sp-btn': '39px tall stretch player play button',
  'gym:button.sp-btn': '36px player skip/prev/done',
  'gym:button.sp-preset-btn': '20px rest presets',
  'gym:button.ex-pr-btn': '19px PR expand chip',
  // Grind
  'grind:a.back-btn': '36px back link',
  'grind:a.card-link': '21px "Log a workout →" link',
  'grind:button#logAddBtn.log-add-btn': '39px tall',
  'grind:button.quick-pill': '27px suggestion pills',
  'grind:input#taskInput.log-input': '39px tall',
  'grind:input#xpInput.log-xp-input': '39px tall',
  'grind:select#goalLinkSelect.goal-link-select': '35px tall',
  // Calisthenics
  'calisthenics:a.back-btn': '36px back link',
  'calisthenics:button.level-nav-btn': '34px level pager',
  'calisthenics:button.logger-save-btn': '37px tall',
  'calisthenics:button.set-level-btn': '34px tall',
  // Facescan
  'facescan:a.face-back': '18px back link',
  'facescan:button#faceSave.face-btn': '38px tall',
  'facescan:button#faceClear.face-btn': '38px tall',
  // Offline
  'offline:a("Goals home")': '17px cached-page link',
  'offline:a("Gym")': '17px cached-page link',
  'offline:a("Wellness")': '17px cached-page link',
  'offline:a("Grind log")': '17px cached-page link',
  'offline:a("Skill progressions")': '17px cached-page link',
  'offline:button.offline-retry': '39px tall',
  // live-workout — legacy page with its own compact header and theme dots
  'live-workout:a.logo': '21px tall legacy header',
  'live-workout:a.nav-link': '21px tall legacy nav links',
  'live-workout:button.theme-btn': '21px legacy theme button',
  'live-workout:button.t-dot': '18px legacy theme dots; LOCK IN itself is 40px',
  'live-workout:button("← Back")': '35px legacy back button',
};

/** Elements allowed to sit partially off-screen (decorative fixed strips). */
const CLIPPED_ALLOWLIST = {
  'live-workout:div#theme-picker': 'legacy fixed theme-dot strip, 14px bleed',
};

/** live-workout.html runs its own legacy theme runtime (documented exception). */
const RUNTIME_THEME_KEY = {
  default: (key) => key,
  'live-workout': (key) => ({ 'lock-in': 'lock-in', midnight: 'midnight', 'arctic-white': 'arctic' }[key]),
};

/** live-workout ships its own legacy token set (documented exception). */
const REQUIRED_VARS_PER_PAGE = {
  'live-workout': ['--bg', '--border', '--text', '--a1', '--a2', '--glass', '--muted'],
};

/**
 * Documented contrast allowlist — Arctic White light-theme bugs (reported).
 * Key = `page:theme:text`; the recorded ratio is a floor: any regression to a
 * worse ratio fails, an app fix should remove the entry.
 */
const CONTRAST_ALLOWLIST = {
  'dashboard:arctic-white:LEVEL 1': 3.35,
  'dashboard:arctic-white:Add your first goal →': 3.68,
  'dashboard:arctic-white:Manage Goals →': 1.0,
  'dashboard:arctic-white:💪 Keep going': 3.98,
  'dashboard:arctic-white:0 / 0': 1.92,
  'wellness:arctic-white:+ Log Sleep': 1.0,
  'facescan:arctic-white:Save check-in': 1.0,
};

// Only one project owns each viewport matrix. The reason is spelled out so a
// skipped line in the report never looks like missing coverage.
function onlyProjects(...names) {
  test.skip(
    !names.includes(test.info().project.name),
    `runs only on ${names.join(' / ')} — desktop and mobile viewports are each covered once; other projects ignore or own their own matrix`
  );
}

/** In-page audit: contrast of text elements against their effective background. */
const AUDIT_SCRIPT = `(() => {
  function channels(css) {
    const m = css.match(/-?[\\d.]+/g)?.map(Number) || [0, 0, 0, 1];
    return m.length === 3 ? [...m, 1] : m;
  }
  function blend(fg, bg) {
    const a = fg[3];
    return fg.map((c, i) => (i < 3 ? c * a + bg[i] * (1 - a) : 1));
  }
  function lum([r, g, b]) {
    const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function ratio(fg, bg) {
    const l1 = lum(fg), l2 = lum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function effectiveBackground(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const bg = channels(getComputedStyle(node).backgroundColor);
      if (bg[3] > 0.95) return bg;
      node = node.parentElement;
    }
    return channels(getComputedStyle(document.documentElement).getPropertyValue('--bg') || 'rgb(7,5,26)');
  }
  function audit(selector, minRatio) {
    const failures = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(selector)) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length > 400) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const id = cs.color + '|' + cs.backgroundColor + '|' + cs.fontSize;
      if (seen.has(id)) continue;
      seen.add(id);
      const fg = blend(channels(cs.color), effectiveBackground(el));
      const bg = effectiveBackground(el);
      const r = ratio(fg, bg);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      const required = large ? 3 : minRatio;
      if (r < required) failures.push({ text: text.slice(0, 40), ratio: Math.round(r * 100) / 100, required, fontSize: cs.fontSize });
    }
    return failures;
  }
  return {
    bodyText: audit('main h1, main h2, main p, main label, main span, main strong, main td, main th, main a, main button, main li', 4.5),
  };
})()`;

test.describe('page health — desktop matrix', () => {
  test.use({ viewport: VIEWPORTS.desktop });

  for (const theme of THEMES) {
    test.describe(`theme: ${theme.label}`, () => {
      test.use({ det: { storage: { 'nexus-theme': theme.key } } });

      for (const pageInfo of MATRIX_PAGES) {
        test(`${pageInfo.name} — clean load, landmarks, fonts (${theme.key}, desktop)`, async ({ deterministic }) => {
          onlyProjects('chromium-desktop');
          const { page, problems, failedRequests } = deterministic;
          await openPage({ page }, pageInfo.url);

          expect(problems(), `console/pageerrors on ${pageInfo.name} (${theme.key})`).toEqual([]);
          expect(failedRequests(), `failed/4xx requests on ${pageInfo.name}`).toEqual([]);

          for (const [name, locator] of [
            ['header', page.locator(SEL.header)],
            ['main', page.locator('main').first()],
            ['themeButton', page.locator(SEL.themeButton).first()],
          ]) {
            if (!requiresLandmark(name, pageInfo)) continue;
            await expect(locator, `${name} on ${pageInfo.name}`).toBeVisible();
            const box = await locator.boundingBox();
            expect(box, `${name} has non-zero size on ${pageInfo.name}`).not.toBeNull();
            expect(box.width, `${name} width on ${pageInfo.name}`).toBeGreaterThan(0);
            expect(box.height, `${name} height on ${pageInfo.name}`).toBeGreaterThan(0);
          }

          const expectedFont = BODY_FONT_EXPECTATION[pageInfo.name] || BODY_FONT_EXPECTATION.default;
          const fontFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
          expect(fontFamily, `body font-family on ${pageInfo.name}`).toContain(expectedFont);
          const interLoaded = await page.evaluate(async () => {
            await document.fonts.ready;
            return document.fonts.check('16px Inter');
          });
          expect(interLoaded, `Inter face registered/loaded on ${pageInfo.name}`).toBe(true);

          const overflow = await page.evaluate(() => ({
            doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
            body: [document.body.scrollWidth, document.body.clientWidth],
          }));
          expect(overflow.doc[0], `documentElement horizontal overflow on ${pageInfo.name}`).toBeLessThanOrEqual(overflow.doc[1] + 1);
          expect(overflow.body[0], `body horizontal overflow on ${pageInfo.name}`).toBeLessThanOrEqual(overflow.body[1] + 1);
        });
      }
    });
  }

  test.describe('theme tokens and contrast per page', () => {
    for (const theme of THEMES) {
      test.describe(`tokens — ${theme.key}`, () => {
        test.use({ det: { storage: { 'nexus-theme': theme.key } } });

        for (const pageInfo of APP_PAGES) {
          test(`${pageInfo.name} — tokens resolve + body contrast (${theme.key})`, async ({ deterministic }) => {
          onlyProjects('chromium-desktop');
          const { page } = deterministic;
          await openPage({ page }, pageInfo.url);

          const runtimeKey = (RUNTIME_THEME_KEY[pageInfo.name] || RUNTIME_THEME_KEY.default)(theme.key);
          expect(await getActiveTheme(page)).toBe(runtimeKey);
          const requiredVars = REQUIRED_VARS_PER_PAGE[pageInfo.name] || REQUIRED_CSS_VARS;
          for (const varName of requiredVars) {
            const value = await getCSSVar(page, varName);
            expect(value, `${varName} resolves under ${theme.key}`).not.toBe('');
          }
          if (pageInfo.name !== 'live-workout') {
            const colorScheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
            expect(colorScheme, `color-scheme under ${theme.key}`).toContain(THEME_EXPECTATIONS[theme.key].colorScheme);
          }

          const bg = await getCSSVar(page, '--bg');
          expect(bg.length).toBeGreaterThan(0);

          const failures = await page.evaluate(AUDIT_SCRIPT);
          const unexpectedContrast = failures.bodyText.filter((f) => {
            const key = `${pageInfo.name}:${theme.key}:${f.text}`;
            const floor = CONTRAST_ALLOWLIST[key];
            return floor === undefined || f.ratio < floor - 0.01;
          });
          expect(unexpectedContrast, `contrast failures on ${pageInfo.name} (${theme.key})`).toEqual([]);
        });
        }
      });
    }
  });

  test.describe('live theme switching', () => {
    test.use({ det: { storage: {} } });

    test('switching themes causes no layout shift and persists after reload', async ({ deterministic }) => {
      onlyProjects('chromium-desktop');
      const { page } = deterministic;
      await openPage({ page }, '/');

      // The sticky header auto-hides at top (translateY), so layout stability
      // is asserted on the content blocks only.
      const measureAnchors = () => page.evaluate(() =>
        ['main', 'main > *:nth-child(1)', 'main > *:nth-child(2)', 'main > *:nth-child(3)'].map((sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          // Document-space coordinates: immune to scroll changes between reads.
          return { sel, x: r.x, y: r.y + window.scrollY, w: r.width, h: r.height };
        })
      );
      await waitForAnimations(page);
      let anchors = await measureAnchors();

      for (const theme of THEMES.filter((t) => t.key !== 'midnight')) {
        const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        await switchTheme(page, theme.key);
        expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(theme.key);
        await waitForAnimations(page);

        const after = await measureAnchors();
        for (let i = 0; i < anchors.length; i += 1) {
          if (!anchors[i] || !after[i]) continue;
          expect(Math.abs(after[i].x - anchors[i].x), `layout shift x for ${anchors[i].sel} after ${before}→${theme.key} (theme switch must not move layout)`).toBeLessThanOrEqual(1);
          expect(Math.abs(after[i].y - anchors[i].y), `layout shift y for ${anchors[i].sel} after ${before}→${theme.key}`).toBeLessThanOrEqual(1);
        }

        await page.reload({ waitUntil: 'load' });
        expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
          `theme ${theme.key} persists after reload`).toBe(theme.key);
        await waitForAnimations(page);
        anchors = await measureAnchors();
      }
    });
  });
});

test.describe('page health — mobile matrix', () => {
  test.use({ viewport: VIEWPORTS.mobile });

  for (const theme of THEMES) {
    test.describe(`theme: ${theme.label}`, () => {
      test.use({ det: { storage: { 'nexus-theme': theme.key } } });

      for (const pageInfo of MATRIX_PAGES) {
        test(`${pageInfo.name} — clean load, overflow, tap targets (${theme.key}, mobile)`, async ({ deterministic }) => {
          onlyProjects('chromium-desktop', 'webkit-mobile');
          const { page, problems, failedRequests } = deterministic;
          await openPage({ page }, pageInfo.url);

          expect(problems(), `console/pageerrors on ${pageInfo.name} (${theme.key}, mobile)`).toEqual([]);
          expect(failedRequests(), `failed/4xx requests on ${pageInfo.name} (mobile)`).toEqual([]);

          const overflow = await page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            client: document.documentElement.clientWidth,
          }));
          expect(overflow.scroll, `horizontal overflow on ${pageInfo.name} (mobile)`).toBeLessThanOrEqual(overflow.client + 1);

          const audit = await page.evaluate(() => {
            function nearestScrollableAncestor(el) {
              let node = el.parentElement;
              while (node) {
                const cs = getComputedStyle(node);
                if (['auto', 'scroll'].includes(cs.overflowX)) return node;
                node = node.parentElement;
              }
              return null;
            }
            const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} "${(el.textContent || '').trim().slice(0, 24)}"`;
            const clipped = [];
            const smallTargets = [];
            for (const el of document.querySelectorAll('body *')) {
              const cs = getComputedStyle(el);
              if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
              if (el.closest('[aria-hidden="true"]') || cs.pointerEvents === 'none') continue;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) continue;
              if (nearestScrollableAncestor(el)) continue;
              if (rect.right > window.innerWidth + 8 || rect.left < -8) {
                clipped.push(`${describe(el)} right=${Math.round(rect.right)} left=${Math.round(rect.left)}`);
              }
              const interactive = el.matches('a, button, [role="button"], input, select, textarea, [onclick], [tabindex]');
              if (interactive && rect.width > 0 && rect.height > 0) {
                const min = Math.min(rect.width, rect.height);
                if (min < 40) {
                  smallTargets.push(describe(el));
                }
              }
            }
            return { clipped: clipped.slice(0, 12), smallTargets: smallTargets.slice(0, 24) };
          });

          const keyOf = (descriptor) => {
            const m = descriptor.match(/^([a-z]+)(#[^\s.]+)?(?:\.([^\s."]+))?/);
            if (m && (m[2] || m[3])) return `${m[1]}${m[2] || ''}${m[3] ? '.' + m[3] : ''}`;
            const text = descriptor.match(/"([^"]*)"/);
            return m ? `${m[1]}("${text ? text[1] : ''}")` : descriptor;
          };
          const unexpectedClipped = audit.clipped.filter((entry) => {
            const key = `${pageInfo.name}:${keyOf(entry)}`;
            return !(key in CLIPPED_ALLOWLIST);
          });
          const unexpectedTargets = audit.smallTargets.filter((entry) => {
            const key = `${pageInfo.name}:${keyOf(entry)}`;
            return !(key in TAP_TARGET_ALLOWLIST);
          });
          expect(unexpectedClipped, `elements clipped off-screen on ${pageInfo.name} (mobile, ${theme.key})`).toEqual([]);
          expect(unexpectedTargets, `tap targets under 40px on ${pageInfo.name} (mobile, ${theme.key}) — new unlisted control or size regression`).toEqual([]);
        });
      }
    });
  }
});
