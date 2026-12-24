# NEXUS-OS Architecture

A zero-framework, local-first personal OS. Static HTML/CSS/JS pages, a Node build
step that copies and hashes assets, Supabase for optional cloud sync behind a
server-side gateway, served from Vercel.

- **Stack:** ES2020 browser JS, plain CSS custom properties, HTML5. Chart.js
  4.4.0 is vendored at `public/vendor/chart.umd.js` for the health charts;
  gym's consistency grid is plain DOM.
- **No bundler, no framework, no client-side build output.** `scripts/build.js`
  copies files, rewrites nothing in the app code, generates the service worker,
  and fails the build on a broken local reference.
- **Local storage is the source of truth.** Cloud sync is an optional mirror,
  not a backend the UI waits on.

## Pages

Pages live in `src/pages/` and are copied twice by the build: to `dist/src/pages/`
(original path, kept for existing links and tests) and to the `dist/` root (what
plain static servers and the service worker serve).

| Page | Route | Source | Purpose |
| --- | --- | --- | --- |
| Dashboard | `/` | `index.html` | OVR ring, XP/rank, goals, grind/gym/wellness/skills/FaceScan cards, week strip, streaks, heatmap |
| Wellness | `/health` | `health.html` | Sleep, habits, recovery, dreams, journal |
| Calisthenics | `/gym` | `gym.html` | 4-day split tracker, PRs, measurements, rest timer, bedtime stretch |
| Grind Log | `/grind` | `grind-log.html` | XP log, tasks, XP bar, rank ladder, attribute grid, muscle map |
| Skills | `/skills` | `progression-tab.html` | Six skill progressions with session history |
| FaceScan | `/facescan` | `facescan.html` | Manual weekly check-in history (no image capture, no AI call) |
| Live Workout | `/live-workout` | `live-workout.html` | Set-by-set workout session that feeds the gym tracker |
| Offline | fallback | `offline.html` | Served by the service worker when a page is unavailable |

`vercel.json` only rewrites `/grind` and `/skills`; the other pages resolve from
the files at the dist root. `scripts/build.js` also writes `dist/grind/index.html`
and `dist/skills/index.html` so a plain static server serves the same URLs.

## Shared scripts

| Module | Responsibility |
| --- | --- |
| `app.js` | Synchronous head bootstrap: first-paint theme, initial route, loading class |
| `theme.js` | `window.NexusTheme`: theme registry, persistence (`nexus-theme`), cross-tab sync, one-time LOCK IN migration |
| `sync.js` | `window.NexusSync`: `/api/state` transport, offline queue, key and item tombstones, hydration |
| `events.js` | `window.NexusEvents`: append-only event log, event factories, local/remote log |
| `nexus-stats.js` | `window.NexusStats`: pure derivation of XP, level, rank, OVR, attributes, streaks, muscle sets |
| `progression.js` | `window.NexusProgression`: storage adapter, rank ladder, attribute grid, muscle map, rank-up moment |
| `workout-persistence.js` | `window.NexusWorkoutStore`: per-day workout documents (`nexus_workout_YYYY-MM-DD`) |
| `topbar.js` | Static header wiring, theme menu, `nexusChime()`, `nexusToast()`, `NEXUS_BACKUP` export/import |
| `animations.js` | Reveal, ripple, overlay motion, ambient layer and the ⌘K command palette |
| `github-health.js` | Optional GitHub contribution panel on the Wellness page |

## Styles

| File | Responsibility |
| --- | --- |
| `themes.css` | Every color token for all four themes (source of truth) |
| `style.css` | Global reset, layout, typography, glassmorphism components |
| `liquid-amethyst.css` | Ambient orbs, glass layers, hero and card treatment |
| `animations.css` | Motion tokens, reveal/ripple rules, ⌘K overlay, toasts, rank-up overlay |

Every page links `themes.css` plus whichever of the other three it uses; page-specific rules stay in that page's `<style>` block. There is no page without `animations.css` except `offline.html`.

### Page → script map

| Page | Scripts |
| --- | --- |
| `index.html` | app, theme, sync, events, nexus-stats, workout-persistence, progression, topbar, animations |
| `health.html` | app, theme, sync, events, nexus-stats, Chart.js (local vendor), topbar, github-health, animations |
| `gym.html` | app, theme, sync, events, nexus-stats, workout-persistence, topbar, animations |
| `grind-log.html` | app, theme, sync, events, nexus-stats, workout-persistence, progression, topbar, animations |
| `progression-tab.html` | app, theme, sync, events, nexus-stats, topbar, animations |
| `facescan.html` | app, sync, theme, topbar, animations |
| `live-workout.html` | app, sync, events, nexus-stats, workout-persistence, animations, topbar |
| `offline.html` | theme, topbar |

Order matters: `sync.js` must load before `events.js` and `progression.js`
(both use `window.NexusSync`), and `nexus-stats.js` before `progression.js`.

## Local storage keys

| Key | Owner | Contents |
| --- | --- | --- |
| `ibrahim_gym_v1` | gym | Tracker state, checked exercises, nutrition, weight |
| `ibrahim_gym_done` | gym | `{ 'YYYY-MM-DD': completedDayCount }` |
| `gym_pr_v1` | gym | Exercise PR history |
| `gym_measurements_v1` | gym | Body measurement history |
| `gym_schedule_v1` | gym | Training day indices (4 days) |
| `ibrahim_stretch_v1` | gym | Bedtime stretch logs |
| `nexus_workout_YYYY-MM-DD` | workout store | Workout document (`{ data: { sessions, source, done, ... } }`) |
| `wellness:habits` | health | Habit definitions |
| `wellness:done:YYYY-MM-DD` | health | Completed habit IDs for the date |
| `wellness:sleep`, `wellness:recovery`, `wellness:dreams`, `wellness:journal` | health | Trackers and journal entries |
| `nexus_wellness_more_v1` | health | Reality checks disclosure preference (UI only) |
| `journal:entry:YYYY-MM-DD` | legacy | Older single-entry journal format (readable, not written) |
| `grind_log_v1` | grind | `{ logs: [{ id, updatedAt, name, xp, cat, date, ts }] }` (sync adds `id`/`updatedAt`) |
| `cali_skills_v1` | skills | `{ [skill]: { level, sessions: [...] } }` |
| `long_goals_v1` | dashboard | Long-term goals |
| `day_window_v1` | dashboard | Wake/sleep window for the energy ring |
| `facescan_history_v1`, `facescan_last_scan` | facescan | Check-in history and latest mirror |
| `nexus_events_v1` | events | Append-only event log (`{ events, acked }`) |
| `nexus_sync_queue_v1` | sync | Pending writes, one entry per key |
| `nexus_deletions_v1` | sync | Synced delete log `{ [key]: epochMs }` |
| `nexus_item_deletions_v1` | sync | Synced per-item delete log `{ [storageKey]: { [itemId]: epochMs } }` |
| `nexus_sync_written_v1` | sync | Device-local last write per key |
| `nexus_backfill_v1` | sync | One-time legacy upload marker |
| `nexus_passphrase_v1` | sync | Device sync key (the `X-Nexus-Key` value) |
| `nexus-theme` | theme | `midnight`, `arctic-white`, `lock-in` (legacy `nexus_theme` readable; legacy dark values normalize to `midnight`) |

## Cloud sync

```
page  →  window.NexusSync  →  POST /api/state  →  Supabase RPCs
                                (X-Nexus-Key)      (service_role)
```

- `api/state.js` is a Vercel serverless function. It validates the request
  shape and payload size (1 MB), checks `X-Nexus-Key` against `NEXUS_SECRET`
  with a timing-safe compare, then calls one of `get_state`, `set_state`,
  `nexus_state_updated_at`, `get_events`, `append_events` using
  `SUPABASE_SERVICE_ROLE_KEY`. No Supabase credential reaches the browser.
- **Tables:** `nexus_state (user_id, key, data, updated_at)` and
  `nexus_events (id, ts, module, type, value, meta, source_key)`.
  Rows are single-user (`user_id = 'nexus-ibrahim'`).
- **Reads:** `load()` reads the remote row, mirrors it into local storage and
  returns `{ data, source }`. If a pending local write exists for that key, the
  local copy wins. If the key is tombstoned, it resolves
  `{ deleted: true, data: null }`.
- **Writes:** `save()` writes locally first, then queues the key and flushes.
  The queue keeps one entry per key (the newest write), so an offline burst
  collapses. Failed flushes stay queued and retry on the next save, `online`,
  or status change to `synced`.
- **Deletes:** `remove()` clears the local key, drops its queued writes, sends
  `p_data: null` (deletes the row) and records a tombstone in
  `nexus_deletions_v1`. Every device reads that log before hydrating or
  backfilling and deletes its own copy, so a cleared key cannot come back.
  A local write newer than the tombstone wins and clears the tombstone.
- **Item deletes:** objects inside a synced list (grind logs, skill sessions,
  sleep/recovery/dream/journal rows, habits, goals, facescan history, workout
  sessions) carry `id` and `updatedAt`. `save()` stamps them — a legacy row
  without an id gets a deterministic content-hash id, so two devices migrating
  the same untouched payload agree — and records `{ id: deletedAt }` in
  `nexus_item_deletions_v1` for every id the write removed. `load()`,
  `hydrate()` and the mirrored local value apply that log before any page
  merge, so a union merge cannot resurrect the row. An item whose
  `updatedAt` is newer than its `deletedAt` survives (edit-after-delete) and
  clears the entry; a tie keeps the delete. Entries are collected after 30
  days, and `hydrate()` refreshes the item log before merging instead of
  waiting out the 15s TTL.
- **Open pages:** applying tombstones dispatches `nexus:sync-deleted` on
  `window` with `detail.keys`, and each tracker page redraws from storage.
  The log is re-read on `focus`, `online`, and `visibilitychange` (15s TTL).
- **Backfill:** the first time a device sees the gateway it uploads any legacy
  local keys with insert-only writes; an existing row always wins, and
  tombstoned keys are skipped.
- **Events:** `NexusEvents` keeps the local log and pushes unacknowledged
  events to `append_events`; `get_events` merges the remote log back on
  reconnect. IDs are deterministic per source activity, so replays never
  double count.

## Build pipeline

`node scripts/build.js` (also `npm run build`):

1. Wipe and recreate `dist/`.
2. Copy `sw.js`, all of `src/`, `public/`, and the runtime `src/scripts`,
   `src/styles`, `src/data` directories to their `dist/` aliases.
3. Copy each page to the `dist/` root, and write `dist/grind/index.html` and
   `dist/skills/index.html`.
4. Copy `src/data/manifest.json` to `dist/manifest.json`, and the dashboard to
   `dist/index.html`.
5. Validate every local `src`/`href`/`srcset`/`url()`/manifest reference in the
   shipped HTML, CSS and manifest; a missing local asset fails the build.
6. Hash the worker template plus every shipped file (SHA-256), inject
   `nexus-<20 hex chars>` as the cache name and the full file list as the
   precache inventory, and write `dist/sw.js`.

There is no transpile step: `dist/` is the source plus the generated worker.

## Service worker

`sw.js` is a template. The build replaces `__NEXUS_CACHE_NAME__` and
`__NEXUS_PRECACHE_FILES__`; never edit those by hand or serve the template.

- `install`: precache every shipped file, skip waiting.
- `activate`: delete every `nexus-*` cache that is not the current one, claim
  clients.
- HTML navigations: network first with a 10s timeout, fall back to the cached
  page, its clean-route alias, or `/offline.html`.
- Same-origin GET assets: cache first, revalidate in the background.
- Cross-origin requests, `/api/` and non-GET requests are untouched, so sync
  always reaches the network.

The current inventory is 61 files; `dist/sw.js` is the authoritative list.

## Backups

`window.NEXUS_BACKUP` in `topbar.js`:

- `exportJSON()` bundles every NEXUS key into
  `nexus-backup-YYYY-MM-DD.json`.
- `importJSON(text)` validates the payload, writes it through
  `NexusSync.restore()` (so restores sync), and applies `null` values as
  deletions.

## Tests

`tests/` holds the Playwright suite (three projects: chromium-desktop,
chromium-mobile, webkit-mobile) and the Node unit tests. Every browser test
uses a fixed clock, seeded `Math.random`, seeded storage, local font fixtures,
the locally served Chart.js and an in-memory `/api/state` gateway, so runs are
deterministic and never touch Supabase.

| Layer | File | Covers |
| --- | --- | --- |
| 1 | `layer1-page-health.spec.js` | Every page renders without console errors or failed requests |
| 2 | `layer2-visual.spec.js` | Screenshots: page × theme × viewport, key components |
| 3 | `layer3-animations.spec.js` | Reveal/orb motion, overlays, CLS, listener leaks |
| 4 | `layer4-feature-logic.spec.js` | Gym, live workout, grind, skills, wellness, dashboard, deletion propagation |
| 5 | `layer5-sync.spec.js` | `/api/state` protocol, offline queue, deletes, events push |
| 6 | `layer6-pwa.spec.js` | Service worker cache, offline fallback, manifest |
| 7 | `layer7-performance.spec.js` | Load and render budgets |
| 8 | `layer8-accessibility.spec.js` | axe rules and keyboard access |
| — | `theme-rollout.spec.js` | Every theme applies, persists and survives navigation |
| — | `tests/unit/*.test.cjs` | Build output and secret guard, sync runtime, events, stats, migrations, state API |

Viewport-matrix layers (1, 2, 3, 6, 7) are owned by `chromium-desktop`, which iterates both
viewports internally; the mobile projects ignore those files and `webkit-mobile` reports the
`chromium-desktop`-only cases as skipped. `docs/TEST_SKIPS.md` lists them with the
owning coverage.
