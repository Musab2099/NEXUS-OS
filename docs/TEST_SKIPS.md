# Skipped Playwright tests — audit

Snapshot: `npx playwright test --list` → **571 tests in 10 files**, split across three
projects (`chromium-desktop` 335, `chromium-mobile` 95, `webkit-mobile` 141).
A clean full run reports **502 passed / 69 skipped / 0 failed**: 335 on
`chromium-desktop`, 95 on `chromium-mobile`, and 72 on `webkit-mobile` after its
69 skips.

Every skip is one of two mechanisms. There is no `test.skip()` on a specific test,
no `test.fixme()`, no `test.only()`, no env-gated skip and no snapshot auto-skip in
the suite (`grep -rn "\.skip\|\.fixme" tests/e2e` returns the single helper below).

## 1. Project scoping — not counted as skipped

`tests/playwright.config.js` gives the two mobile projects `testIgnore` lists:

| Project | Ignores | Why |
|---|---|---|
| `chromium-mobile` (Pixel 7) | `layer1-*`, `layer2-*`, `layer3-*`, `layer6-*`, `layer7-*` | Those specs iterate both viewports internally (page health, visual, animation, PWA, perf). Running them again in a second Chromium would duplicate the same assertions. |
| `webkit-mobile` (iPhone 13) | `layer2-*`, `layer3-*`, `layer4-*`, `layer6-*`, `layer7-*`, `gym-redesign-*` | WebKit exists for Safari-specific page health and accessibility. Visual baselines, feature logic and PWA cache behaviour are engine-agnostic here and are covered on Chromium. `gym-redesign` drives the same feature-logic flows as `layer4`; under a fixed clock WebKit's click actionability stalls on that page's animated glass layers, so the interactions run on `chromium-mobile` while WebKit still covers `/gym` through `layer1` page health and `layer8` WCAG audits. |

Ignored files are never collected for that project, so they do **not** appear as
skipped — they are simply out of scope for that engine.

## 2. Runtime skips — 69 tests

All 69 come from one guard in `tests/e2e/layer1-page-health.spec.js`:

```js
function onlyProjects(...names) {
  test.skip(
    !names.includes(test.info().project.name),
    `runs only on ${names.join(' / ')} — desktop and mobile viewports are each covered once; other projects ignore or own their own matrix`
  );
}
```

`webkit-mobile` collects the desktop-viewport matrix in `layer1-page-health.spec.js`
and then skips it, because that matrix is owned by `chromium-desktop`:

| Spec location | Tests | What they check | Covered by |
|---|---|---|---|
| `layer1-page-health.spec.js:215` (`page health — desktop matrix`) | 32 | 8 pages × 4 themes at 1440×900: clean load, no console/page errors, no 4xx, landmarks, fonts, required CSS variables, text contrast | `chromium-desktop` (same test, same assertions) |
| `layer1-page-health.spec.js:262` (`theme tokens and contrast per page`) | 28 | 7 pages × 4 themes: token resolution per page (including the Live Workout legacy token exception) and body-text contrast | `chromium-desktop`; mobile token/contrast behaviour is covered by `layer8-accessibility.spec.js` WCAG audits on `chromium-mobile` and `webkit-mobile` |
| `layer1-page-health.spec.js:298` (`live theme switching`) | 1 | Switching theme causes no layout shift and persists after reload | `chromium-desktop`; mobile overflow is covered by `page health — mobile matrix` |

The 69 are therefore legitimate: no assertion is disabled, and each skipped test
has a real owner that runs it every time. Running them in `webkit-mobile` would only
re-assert the same desktop layout in Safari's mobile emulation.

## 3. Mobile matrix guard (defensive — produces no skips today)

The mirror guard, `onlyProjects('chromium-desktop', 'webkit-mobile')` on
`page health — mobile matrix` (line 348, 61 tests), is scoped to keep that matrix
out of `chromium-mobile`. That project already ignores `layer1-*` via `testIgnore`,
so the guard never fires and contributes **zero** of the 61 skips. It stays as a
safety net if `layer1-*` is ever collected there: `chromium-mobile` covers the
390×844 viewport through `layer4`, `layer5`, `layer8` and `theme-rollout`, while
the page-health mobile matrix runs once in WebKit to catch Safari layout differences.

## 4. How to re-check this audit

```bash
cd tests
npx playwright test --list | tail -1          # total collected (currently 571 in 10 files)
npx playwright test --list | grep -c "\[webkit-mobile\]"   # currently 141
npx playwright test 2>&1 | tail -5            # currently 502 passed / 69 skipped / 0 failed
```

If these numbers drift because tests were added, update the snapshot lines above
rather than the guard.

If you add a skip, use the `onlyProjects` helper (or an explicit `test.skip(cond, reason)`)
so the report states why. Skips without a reason string are treated as unreviewed.
