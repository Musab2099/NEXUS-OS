# NEXUS-OS Testing

Node unit tests plus a Playwright suite. `npm test` from the repo root runs both, and it is required to pass before any push (including agent pushes).

## Prerequisites

```bash
npm install                  # root: build tooling only
npm --prefix tests install   # @playwright/test, axe-core, PGlite
cd tests && npx playwright install chromium webkit && cd ..
```

The Playwright config builds `dist/` and serves it on `127.0.0.1:3100` through `tests/server.cjs`, with a dummy `SUPABASE_URL`/`SUPABASE_KEY`. It never reuses a running server, so **do not run `npm run build` while the suite is running** — the build wipes `dist/` under the test server.

## Commands

```bash
npm test                     # unit suite, then the full three-project matrix
npm run test:unit            # node --test tests/unit/*.test.cjs
npm run test:e2e             # Playwright only
npm run test:visual          # layer2 screenshot comparison only
npm --prefix tests run test:pwa | test:performance | test:a11y
npm --prefix tests run test:update-snapshots   # intentional design changes only
npm --prefix tests run test:report            # open the last HTML report

BASE_URL=https://<preview>.vercel.app npm --prefix tests test   # against a deployment
```

A local pass does not prove Vercel routing; run the `BASE_URL` pass for a deploy check.

## Layout

```
tests/
├── e2e/
│   ├── layer1-page-health.spec.js   page × theme × viewport health, console/network errors
│   ├── layer2-visual.spec.js        screenshot baselines (+ *-snapshots/)
│   ├── layer3-animations.spec.js    motion, overlays, CLS, listener leaks, easing tokens
│   ├── layer4-feature-logic.spec.js feature behaviour per page, deletions, rank-up
│   ├── layer5-sync.spec.js          /api/state protocol, queue, tombstones, two-device flows
│   ├── layer6-pwa.spec.js           service worker, offline fallback, manifest
│   ├── layer7-performance.spec.js   load and render budgets
│   ├── layer8-accessibility.spec.js axe WCAG A/AA + keyboard focus
│   └── theme-rollout.spec.js        all four themes apply, persist, survive navigation
├── unit/                            build, shipped-secret guard, sync, events, stats,
│                                    progression, workout persistence, migration, state API
├── helpers/deterministic.js         fixed clock, seeded random/storage, openPage, gateway mock
├── helpers/index.js                 PAGES, THEMES, VIEWPORTS, selectors, theme switching
├── helpers/supabase-mock.js         in-memory /api/state gateway
├── fixtures/chart.umd.min.js        pinned Chart.js served locally
├── server.cjs                       zero-dependency static server
└── playwright.config.js             three projects + webServer
```

## Projects and skips

| Project | Device | Runs |
| --- | --- | --- |
| `chromium-desktop` | Desktop Chrome, 1440×900 | Everything, including the page × theme × viewport matrices |
| `chromium-mobile` | Pixel 7 emulation | Layers 4, 5, 8, theme-rollout |
| `webkit-mobile` | iPhone 13 / WebKit | Layer 1, 5, 8, theme-rollout |

Layer1's viewport-matrix tests are owned by `chromium-desktop`, so `webkit-mobile` collects them and reports them as skipped rather than duplicating the run. `docs/TEST_SKIPS.md` lists every skip with the coverage that owns it — do not add silent skips; state the reason in the guard.

## Determinism

Every browser test uses a fixed clock, seeded `Math.random`, seeded storage, local font fixtures, vendored Chart.js and an in-memory `/api/state` gateway. No test touches Supabase or the network. PWA tests opt into service workers; other tests block them so request mocks stay authoritative.

Because the clock is frozen, timestamp-ordering behaviour that needs two distinct times (for example "edit newer than delete") belongs in `tests/unit/`, not the browser suite.

## Adding coverage

1. Put the test in the layer whose contract it protects, or create a new `layerN-*.spec.js` if it is a new contract.
2. Import `test`/`expect`/`openPage` from `helpers/deterministic.js` so the test is isolated.
3. Add stable selectors to `helpers/index.js` instead of hardcoding page markup in the spec.
4. New page? Add it to `PAGES` in `helpers/index.js` and to `ROOT_PAGE_FILES` in `scripts/build.js`.
5. Only refresh baselines when the design change is intentional, and commit the new PNGs with the change.

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every test 404s | `dist/` missing or wiped mid-run | Let the webServer build finish; do not run `npm run build` concurrently |
| `nav-link [data-route="X"] not found` | A page's static header lacks the link | Add it to every page's `<header>` |
| `data-theme` not applied | `theme.js` missing or blocked | Check the script tag and `NexusTheme.init()` |
| Visual diff over 1% | Real change or stale baseline | Inspect the diff; refresh only if the change is intentional |
| Service worker test fails | `dist/sw.js` stale or a reference missing | Rebuild; the build fails on a broken local reference |
| `NexusWorkoutStore is undefined` | `workout-persistence.js` not loaded | Check the script order on that page |
| Sync test times out | Gateway mock not installed before navigation | Use `openPage`/`installGateway` helpers |

## CI

`.github/workflows/test.yml` runs `npm test` on Windows for pushes to `main`, `master` and `feat/sync-and-dashboard-redesign`, uploads the HTML report always and failure artifacts on failure. Visual baselines are generated on `win32`; a differing platform will produce diffs.
