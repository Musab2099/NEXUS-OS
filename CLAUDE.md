# NEXUS-OS — Agent Reference

Ibrahim's personal operating system: a zero-dependency, local-first PWA built as static HTML/CSS/JS pages that share one design system ("Liquid Amethyst"), copied into `dist/` by a Node script and served from Vercel with optional Supabase cloud sync behind a server-side gateway.

**Stack:** Vanilla JS (ES2020), vanilla CSS custom properties, HTML5. Chart.js 4.4.0 is vendored at `public/vendor/chart.umd.js` for the health charts (gym uses a DOM heatmap). No framework, no bundler, no runtime npm dependency in the browser. `scripts/build.js` copies files, generates the service worker and refuses to ship a credential.

## Commands

```bash
npm run build        # node scripts/build.js → ./dist
npm run dev          # build, then serve dist/ on :3000
npm test             # unit suite first, then the full Playwright matrix
npm run test:unit    # node --test tests/unit/*.test.cjs
npm run test:e2e     # browser suite only (cd tests)
npm run test:headed  # browser suite with a visible window
npm run test:visual  # layer2 screenshot comparison only
npm run clean        # remove dist/
```

**Rule:** `npm test` must finish with zero failures before any push, including agent pushes. Never skip a suite, weaken an assertion, or update a visual baseline to hide a regression.

**Never run `npm run build` while the Playwright suite is running** — it wipes and rewrites `dist/` underneath the test server.

## Repository map

```
nexus-os/
├── src/
│   ├── pages/                  # one self-contained HTML file per surface
│   │   ├── index.html          # Dashboard: OVR ring, XP/rank, goals, cards, week strip
│   │   ├── health.html         # Wellness: sleep, habits, recovery, dreams, journal
│   │   ├── gym.html            # Calisthenics: 4-day split, PRs, rest timer, bedtime stretch
│   │   ├── grind-log.html      # XP log, tasks, rank ladder, attribute grid
│   │   ├── progression-tab.html# Skill progressions + session history
│   │   ├── facescan.html       # Weekly check-in history (manual, no image/AI)
│   │   ├── live-workout.html   # Set-by-set session logger fed by workout-persistence.js
│   │   └── offline.html        # Service-worker fallback
│   ├── scripts/
│   │   ├── app.js              # Synchronous head bootstrap: first-paint theme + initial route
│   │   ├── theme.js            # window.NexusTheme: theme registry, persistence, cross-tab sync
│   │   ├── topbar.js           # Static-header wiring, theme menu, chime, toast, window.NEXUS_BACKUP
│   │   ├── animations.js       # Ambient/orb/reveal engine + the ⌘K palette (window.NexusPalette)
│   │   ├── sync.js             # window.NexusSync: /api/state transport, queue, tombstones, hydration
│   │   ├── events.js           # window.NexusEvents: append-only event log shared by every module
│   │   ├── nexus-stats.js      # window.NexusStats: pure XP/rank/OVR/streak derivation
│   │   ├── progression.js      # window.NexusProgression: storage adapter, rank ladder, rank-up overlay
│   │   ├── workout-persistence.js # window.NexusWorkoutStore: nexus_workout_YYYY-MM-DD documents
│   │   └── github-health.js    # Optional PAT-based GitHub panel on the Wellness page
│   ├── styles/
│   │   ├── themes.css          # Every color token, per theme (source of truth)
│   │   ├── style.css           # Global base, layout, glassmorphism components
│   │   ├── liquid-amethyst.css # Ambient orbs, glass layers, hero/card treatment
│   │   └── animations.css      # Motion system, tokens, ⌘K overlay, toasts, rank-up overlay
│   └── data/manifest.json      # PWA manifest
├── api/state.js                # Vercel function: the only holder of Supabase credentials
├── supabase/migrations/        # Ordered SQL schema + RLS for nexus_state / nexus_events
├── scripts/build.js            # Copy + service-worker generator + shipped-secret guard
├── sw.js                       # Service-worker template (hash and inventory are generated)
├── tests/
│   ├── e2e/                    # layer1..layer8 + theme-rollout (the only specs collected)
│   ├── unit/                   # Node tests: build, sync, events, stats, migration, API, secrets
│   ├── helpers/                # deterministic fixtures, gateway mock, page/section selectors
│   ├── fixtures/               # pinned Chart.js for the test server
│   ├── server.cjs              # zero-dependency static server on :3100
│   └── playwright.config.js    # 3 projects: chromium-desktop, chromium-mobile, webkit-mobile
├── docs/                       # ARCHITECTURE, SECURITY_NOTES, MANUAL_STEPS, TEST_SKIPS, history/
├── public/                     # icons served from the dist root
├── vercel.json                 # build command, dist output, /grind + /skills rewrites
└── CLAUDE.md                   # this file
```

`dist/` is generated and gitignored. Node-only tooling (`node_modules/`, Supabase CLI link state, Playwright logs/reports) is never committed.

## Where code goes

- **A page** is one HTML file in `src/pages/` that carries its own static `<header class="navbar" data-navbar>`; `topbar.js` only wires it, never renders it. Add the file to `ROOT_PAGE_FILES` in `scripts/build.js` and, if it needs a clean URL, to `vercel.json`.
- **Shared behaviour** goes in `src/scripts/` as an IIFE that publishes exactly one `window.Nexus*` object. Page-local behaviour stays inside that page.
- **Shared styling** goes in one of the four CSS files above. Page-specific rules stay in the page's `<style>` block.
- **New data** gets a namespaced localStorage key and, if it must follow the user across devices, a row in the sync key list.
- **A new test** belongs in the matching `tests/e2e/layerN-*.spec.js` or in `tests/unit/`. New browser coverage uses `tests/helpers/deterministic.js` so timing is deterministic.

## Build system

`node scripts/build.js`:

1. Copies `src/` and `public/` into `dist/`, plus `sw.js`.
2. Copies every page to the dist root so plain static servers resolve `/health.html`, and writes `dist/grind/index.html` + `dist/skills/index.html` for clean URLs.
3. Verifies every local `src`/`href`/manifest reference resolves, and fails the build if one does not.
4. Generates the service worker cache name from a SHA-256 hash of all shipped files and precaches that inventory.
5. Runs the shipped-secret guard: build fails if a server credential name, JWT, `service_role` marker, or the literal value of a build env secret appears in anything shipped. See `docs/SECURITY_NOTES.md`.

There is no client-side bundling, transpiling or minification. Source is served as written.

## Service worker

`sw.js` is a template. The build injects `nexus-<content hash>` and the shipped-file inventory; never hand-edit the cache name or inventory, and never serve the template directly — serve `dist/`. Missing local HTML/CSS/manifest references fail the build.

## Design system — Liquid Amethyst

Deep Cyber Amethyst glassmorphism: dark layered glass, violet/magenta accents, blurred ambient orbs.

| Theme | Key | Notes |
| --- | --- | --- |
| Midnight | `midnight` | Default; deep navy shell, violet accents, split border tokens |
| Arctic White | `arctic-white` | Light theme |
| LOCK IN | `lock-in` | Near-black shell, motion trimmed by `animations.css` |

Runtime (`src/scripts/theme.js` + `themes.css`) is the source of truth. New users get Midnight. Stored `nexus-dark`, `amethyst`, `periwinkle`, `peri` and `focus` values migrate to `midnight`; `arctic`/`ice` map to `arctic-white`; stored `lock-in` and `arctic-white` stay as they are. Ice is an alias, not a theme. `nexus_lock_in_migration_v1` is kept for compatibility but no longer overwrites a stored choice.

**Borders:** `--border` is the quiet card border. `--border-strong` is for inputs, focus rings and interactive control edges, and stays at or above 3:1 against the adjacent surface.

**Tokens:** all colors come from custom properties in `themes.css`; never hardcode hex in a page or component. `--cyan` exists only as a legacy alias and must not be used for new work in the dark themes.

## LocalStorage schema (core)

| Key | Owner | Contents |
| --- | --- | --- |
| `nexus-theme` / `nexus_theme` | theme.js | Active theme key; legacy key still read |
| `nexus_lock_in_migration_v1` | app.js, theme.js | One-time LOCK IN rollout marker |
| `ibrahim_gym_v1`, `ibrahim_gym_done`, `gym_pr_v1`, `gym_measurements_v1`, `gym_schedule_v1`, `ibrahim_stretch_v1` | gym.html | Tracker state, completions, PRs, measurements, schedule, bedtime stretch logs |
| `wellness:habits`, `wellness:done:YYYY-MM-DD`, `wellness:sleep`, `wellness:recovery`, `wellness:dreams`, `wellness:journal`, `nexus_wellness_more_v1` | health.html | Wellness trackers, journal, and the Reality checks disclosure preference |
| `grind_log_v1`, `cali_skills_v1`, `long_goals_v1`, `day_window_v1` | pages | XP log, skill progressions, goals, wake/sleep window |
| `facescan_history_v1`, `facescan_last_scan` | facescan.html | Check-in history and latest mirror |
| `nexus_workout_YYYY-MM-DD` | workout-persistence.js | Workout document `{ data: { sessions, source, done } }` |
| `nexus_events_v1` | events.js | Append-only event log |
| `nexus_sync_queue_v1`, `nexus_deletions_v1`, `nexus_item_deletions_v1`, `nexus_sync_written_v1`, `nexus_backfill_v1`, `nexus_passphrase_v1` | sync.js | Queue, key tombstones, item tombstones, last-write map, backfill marker, device sync key |
| `nexus_health_github_config_v1`, `nexus_health_github_cache_v1` | github-health.js | Optional GitHub panel config and cache |

`docs/ARCHITECTURE.md` holds the exhaustive table, including legacy and read-only keys.

## Shared capabilities

- **⌘K palette — `animations.js`.** `Meta+K` / `Ctrl+K` opens the command overlay: navigation to every surface, theme switching with `NexusTheme`, `+30 XP Deep Work`, chime test, export and import. It is not in `topbar.js`.
- **Topbar — `topbar.js`.** Enhances the static header: active route, theme dropdown, `window.nexusChime()` (880→1320 Hz, no audio assets), `window.nexusToast()`, and `window.NEXUS_BACKUP.{exportJSON,importJSON}`.
- **Sync — `sync.js`.** `window.NexusSync`: `save`, `remove`, `restore`, `load`, `hydrate`, `status`, plus `items` helpers. Local write first, then one queued entry per key; offline writes retry on the next save, `online`, or focus.
- **Deletes.** Key deletes write `nexus_deletions_v1`; item deletes inside synced lists write `nexus_item_deletions_v1` keyed by a stable item id. A newer edit wins and clears the tombstone. When tombstones remove local data, `sync.js` dispatches `nexus:sync-deleted`; pages listen and redraw.
- **Events — `events.js`.** Append-only log used for cross-app XP; `NexusEvents.all()` hides events whose item was deleted.
- **Stats — `nexus-stats.js`.** Pure derivation (XP, level, rank, OVR, attributes, streaks, muscle sets) shared by the dashboard and grind log.
- **Workout store — `workout-persistence.js`.** `NexusWorkoutStore` reads/writes per-day workout documents; Live Workout writes them, gym and dashboard read them.

### Cross-app XP

| Trigger | Award |
| --- | --- |
| All daily habits complete (health) | +25 XP `focus` |
| Workout marked done (gym) | +50 XP `fitness` |
| Full 12-pose bedtime stretch (gym, once/day) | +25 XP `wellness` |
| Palette "Log 30 XP Deep Work" | +30 XP `focus` |

## Cloud sync

```
page → window.NexusSync → POST /api/state (X-Nexus-Key) → Supabase RPCs (service_role)
```

`api/state.js` validates shape and size (1 MB), compares `X-Nexus-Key` to `NEXUS_SECRET` in constant time, then calls `get_state` / `set_state` / `nexus_state_updated_at` / `get_events` / `append_events` with `SUPABASE_SERVICE_ROLE_KEY` from the environment. No Supabase credential, and no `process.env` read, ever reaches the browser. The browser's only secret is the device passphrase in `nexus_passphrase_v1`.

Merge rules: local writes win over older remote rows, inserts never clobber newer edits, whole-key and per-item deletes are explicit tombstones, and item tombstones expire after 30 days. `docs/ARCHITECTURE.md` documents the full contract.

## Testing

- `tests/e2e/layer1-page-health` (page × theme × viewport health), `layer2-visual` (screenshots), `layer3-animations`, `layer4-feature-logic`, `layer5-sync` (mocked gateway, real runtime), `layer6-pwa`, `layer7-performance`, `layer8-accessibility`, `theme-rollout`.
- Three projects: `chromium-desktop` runs everything (297 tests); `chromium-mobile` ignores layer1/2/3/6/7 and runs the interaction layers (83); `webkit-mobile` ignores layer2/3/4/6/7 and runs page health, sync, a11y and theme rollout (126). Viewport-matrix specs are owned by `chromium-desktop`, so WebKit collects the desktop matrix in `layer1` and reports it skipped (61) rather than running it twice; ignored files are never collected at all. `docs/TEST_SKIPS.md` records every skip and why it hides no coverage.
- `tests/unit` covers the build (content hash, reference validation, secret guard), the API handler, the SQL migration, sync merge/tombstone logic, events, stats, progression and workout persistence.
- Screenshot baselines live next to `layer2-visual.spec.js`; the PWA test enables service workers, everything else blocks them.

## Non-negotiables

1. No frameworks, no bundlers, no new browser dependencies. Chart.js stays the locally vendored script (`public/vendor/chart.umd.js`) for the health charts.
2. Local storage is the source of truth; cloud sync is an optional mirror the UI never waits on.
3. All colors are theme tokens; all three themes (Midnight, Arctic White, LOCK IN) must keep working.
4. Every page keeps its own static header markup.
5. The gateway secret stays server-side; the shipped-secret guard must stay green.
6. Tests must pass before a push — no skipped suites, no weakened assertions, no refreshed baselines to hide a regression.

## Documentation index

| File | Contents |
| --- | --- |
| `docs/ARCHITECTURE.md` | Pages, module contracts, complete storage list, sync/merge contract |
| `docs/SECURITY_NOTES.md` | Secret boundaries, gateway auth, threat notes |
| `docs/MANUAL_STEPS.md` | Env vars and Supabase setup that a human must do |
| `docs/TEST_SKIPS.md` | Every skipped spec and the coverage that owns it |
| `tests/TESTING.md` | How to run, write and debug the suite |
| `docs/history/` | Completed phase verification reports (historical, not current) |
