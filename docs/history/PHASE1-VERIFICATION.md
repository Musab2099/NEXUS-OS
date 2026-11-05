# Phase 1 verification

## Preserved checkpoint

Pre-existing changes remain in `31a7748` (`feat: add guided bedtime stretch routine and equipment-free workout swaps`), accepted by the user as the checkpoint. No history was amended and nothing was pushed.

## Actually executed

- `cd tests && npm install && npx playwright install chromium`: exit 0; install audit reported zero vulnerabilities.
- Initial root `npm test`: 21 Node tests passed.
- Initial browser `npm test`: 255 passed, 22 failed. Failures included unsupported locator APIs, decorative/offscreen opacity assumptions, worker/redirect behavior, and stale screenshots.
- Intermediate browser run: 269 passed, 15 failed (two content-container selectors and 13 visual comparisons).
- `npx playwright test tests/visual.spec.js --update-snapshots`: 13 passed. Baselines now represent the preserved UI under fixed time, mocked empty sync, isolated font requests, and finite-animation waits. This was baseline generation, not proof of regression correctness.
- Root `npm test` after repairs: 22 Node tests and 291 browser tests passed.
- Added per-document worker registration and redirect regression coverage; repaired missing Live Workout registration via the existing topbar runtime.
- Focused sync and tracker form run: four passed.
- Final root `npm test` after the final runtime/fixture edits: **22 Node tests and 300 Playwright tests passed, zero failures, zero skips**. Browser runtime approximately 4.5 minutes; command exit 0.
- `node --check scripts/build.js`, `node --check tests/server.cjs`, `node --check sw.js`: exit 0.
- `git diff --check`: passed.

## Acceptance coverage

- All eight documents load without console errors or failed local requests.
- Navigation covers the shared navbar, goals anchor, FaceScan and Live Workout via command palette, and offline fallback links.
- All eight documents are checked at 390px and 1280px in all three themes; theme identity and horizontal overflow are asserted. Focus keeps its existing label; Live Workout retains its legacy runtime IDs.
- Worker registration is verified from each document. PWA tests enable workers; non-PWA tests block workers so request mocks cannot be bypassed.
- Offline navigation renders the real fallback and opens cached Gym. Worker network redirects preserve native response semantics.
- Gym completion, grind entry, and skill session forms persist across reload. Real sync uses mocked Supabase transport, saves/loads remotely, protects pending local writes, and flushes on reconnect.
- Isolated build unit test verifies reproducible hashes, content-change invalidation, inventory equality with shipped files, and nonzero build exit for a missing referenced asset.
- Build generated 57 precached files, including sync and progression scripts. Cache identity includes shipped bytes and the worker template.
- Browser tests contain no `waitForTimeout` or skip calls. Visual time and external transports are fixed.

## Files and scope

Build and worker changes: `scripts/build.js`, `sw.js`.
Runtime integration: `src/pages/offline.html`, `src/pages/live-workout.html` (only existing shared runtime includes; pre-existing page work retained).
Required-suite wiring and documentation: `package.json`, `.github/workflows/test.yml`, `CLAUDE.md`, `README.md`, `tests/TESTING.md`, Playwright configuration and existing specs.
New verification support: static test server, shared deterministic fixtures, pinned existing Chart.js 4.4 test asset, sync/tracker smoke specs, build unit test. Thirteen visual baselines refreshed.

## Limitations / manual follow-up

- No database changes, passphrase setup, SQL migration, auth, or Phase 2/3 implementation occurred.
- Supabase was mocked; no live database behavior is claimed.
- GitHub Actions workflow was updated to run the root suite on Windows (matching committed visual baselines), but was not executed remotely.
- No Vercel preview URL was provided and no deployment was pushed or verified. Verify deployed routes, theme layouts, and offline behavior on the actual preview. The local `/__test_redirect` regression fixture is not a production route; provide an equivalent preview redirect when running that test remotely.
- No typecheck command exists in this vanilla-JS project. Node syntax checks and the unit/browser suites were run instead.
