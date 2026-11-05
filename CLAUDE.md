# NEXUS-OS — Agent Reference

Personal browser-based OS. Vanilla HTML/CSS/JS, static PWA, deployed on Vercel with Supabase cloud sync. No frameworks. No bundlers (`build.js` is a credential injector + asset copier).

## What This Is

**NEXUS** — Ibrahim's personal operating system. A zero-dependency, local-first PWA built as a static folder of HTML/CSS/JS pages sharing a unified design system ("Liquid Amethyst").

**Stack:** Vanilla JS (ES2020+), Vanilla CSS, HTML5. Chart.js 4.4 for gym charts. No frontend framework or bundler. Build step via Node.js script (`node scripts/build.js`) copies source to `dist/`. Hosted on Vercel.

## Commands

```bash
# Build the deployable bundle into ./dist
npm run build               # = node scripts/build.js

# Local dev: build, then serve dist on http://localhost:3000
npm run dev

# Or skip the npm wrapper — pure Node
node scripts/build.js

# Run Node unit tests followed by the real Playwright suite
npm test

# Browser-only suite
cd tests && npm test
```

**Service worker cache** — `npm run build` generates `nexus-<content hash>` from shipped files and the worker template. Never bump a manual version or edit the generated inventory.

**Deploy** — push to Git remote, import on Vercel. The `vercel.json` at root runs `node scripts/build.js` and serves `dist/`.

## Architecture

```
nexus-os/
├── src/
│   ├── pages/
│   │   ├── index.html           # Dashboard / home / energy ring
│   │   ├── health.html          # Wellness & habit tracker (Sleep, Habits, Recovery, Dreams, Journal)
│   │   ├── gym.html             # Calisthenics strength tracker + rest timer + bedtime stretch
│   │   ├── grind-log.html       # XP / productivity log
│   │   └── progression-tab.html # Calisthenics skill progressions
│   ├── scripts/
│   │   ├── app.js               # Core OS bootstrap & early theme initialization
│   │   ├── topbar.js            # Global topbar, live tile data, ⌘K palette, chime & backup engines
│   │   ├── sync.js              # Supabase sync logic (credentials injected at build)
│   │   └── event-horizon.js     # Shared interaction engine
│   ├── styles/
│   │   ├── themes.css           # CSS custom property token definitions (amethyst, arctic, peri, ice)
│   │   ├── event-horizon.css    # Global base styles + glassmorphism components
│   │   └── liquid-amethyst.css  # Ambient glass & orb styling
│   └── data/
│       └── manifest.json        # PWA manifest
├── scripts/
│   └── build.js                 # Injects __SUPABASE_URL__ + __SUPABASE_KEY__ into sync.js, copies assets to dist/, builds root index.html
├── dist/                        # Build output (gitignored or Vercel-served)
├── sw.js                        # Service worker template — build-generated content hash and inventory
├── vercel.json                  # Routing config & clean rewrites
├── CLAUDE.md                    # This file
└── README.md                    # Public documentation
```

---

## Build System

```bash
npm run build   # → node scripts/build.js
```

`build.js` does:
1. Replaces `__SUPABASE_URL__` and `__SUPABASE_KEY__` placeholders in `src/scripts/sync.js`.
2. Copies all active pages, scripts, styles, data, and public assets to `dist/`.
3. Generates `dist/index.html` root entry point / redirect to `src/pages/index.html`.

---

## Service Worker

The build injects a SHA-256-based cache name and automatically precaches all shipped files except the worker itself, including all seven app pages and `offline.html`. Missing local HTML/CSS/manifest references fail the build. Do not serve the source worker template directly; serve `dist/`.

Before any push (including agent pushes), run `npm test` and require zero failures. Do not skip suites or update visual baselines to hide regressions.

---

## Design System — Liquid Amethyst

**Aesthetic:** Deep Cyber Amethyst glassmorphism. Dark backgrounds, semi-transparent layered cards, purple/violet accent palette, blurred glow orbs as background animation.

### Themes (Verified)

| Theme | Key | Notes |
|-------|-----|-------|
| NEXUS Dark | `nexus-dark` | Default dark theme |
| Arctic White | `arctic-white` | Light theme |
| Focus | `periwinkle` | Existing periwinkle theme, labeled Focus in the UI |

Runtime (`theme.js` and `themes.css`) is the source of truth. Legacy aliases `amethyst`, `arctic`, `peri`, and `ice` map to these three themes; Ice is not a fourth theme. Live Workout retains its existing `amethyst` / `arctic` / `peri` runtime IDs.

### Token Rules

All colors must use CSS custom properties defined in `themes.css`.
**Banned tokens:** `--cyan` (`#22D3EE`) in Amethyst mode — strictly mapped to `#B026FF`, `#D946EF`, or `#8A2BE2`.

---

## LocalStorage Schema

| Key | Owner | Contents |
|-----|-------|----------|
| `ibrahim_gym_v1` | gym.html | Workout state, exercises checked, nutrition, weight, body measurements |
| `ibrahim_gym_done` | gym.html | Map of workout completions by date (`{ 'YYYY-MM-DD': 1 }`) |
| `gym_pr_v1` | gym.html | Exercise PR history |
| `gym_measurements_v1` | gym.html | Measurement history |
| `gym_schedule_v1` | gym.html | Training day array (4 days of week) |
| `ibrahim_stretch_v1` | gym.html | Bedtime stretch logs (`{ logs: { 'YYYY-MM-DD': { done: boolean, checked: string[], completedAt } } }`) |
| `wellness:habits` | health.html | Array of habit definitions (`[{ id, icon, name }, ...]`) |
| `wellness:done:YYYY-MM-DD` | health.html | Array of completed habit IDs for the date |
| `wellness:sleep` | health.html | Sleep logs |
| `wellness:recovery` | health.html | Muscle soreness, energy, stress |
| `wellness:dreams` | health.html | Dream logs |
| `journal:entry:YYYY-MM-DD` | health.html | Daily journal entry |
| `grind_log_v1` | grind-log.html | `{ logs: [{ name: string, xp: number, cat: string, date: string, ts: number }] }` |
| `cali_skills_v1` | progression-tab.html | `{ [skill]: { level: number, sessions: [{ date, value, unit, level, note }] } }` |
| `long_goals_v1` | index.html | Long-term goal definitions |
| `day_window_v1` | index.html | Wake/sleep times for energy ring |
| `facescan_history_v1` | facescan.html | Weekly check-in history (`[{ date, rating, ts }]`), synced across devices |
| `facescan_last_scan` | facescan.html | Latest check-in mirror (`{ date, rating, timestamp }`) read by the dashboard |
| `nexus_deletions_v1` | sync.js | Synced delete log (`{ [key]: epochMs }`). Tombstoned keys stay deleted on every device |
| `nexus_sync_written_v1` | sync.js | Device-local last write time per key, used to resolve a delete against a later edit |
| `nexus_item_deletions_v1` | sync.js | Synced per-item tombstones `{ [storageKey]: { [itemId]: deletedAt } }`, GC'd after 30 days |
| `nexus-theme` | theme.js | Active theme identifier (`nexus-dark`, `arctic-white`, `periwinkle`); legacy `nexus_theme` remains readable |

---

## Shared Capabilities

### ⌘K Command Palette (`topbar.js`)

Triggered by `Meta+K` / `Ctrl+K` or topbar `COMMAND` button. Glassmorphism overlay search & action launcher.
- **Navigation:** Switch between all 5 apps.
- **Themes:** Shared theme dropdown switches NEXUS Dark, Arctic White, and Focus (`periwinkle`).
- **Quick Actions:**
  - `Log 30 XP Deep Work`
  - `Audio Chime & Haptics Test`
  - `Export All Data (JSON)`
  - `Import Data from JSON File`

### Backup / Restore Engine (`topbar.js`)

`window.NEXUS_BACKUP` — globally accessible object:
- `NEXUS_BACKUP.exportJSON()` → bundles all NEXUS keys into a JSON blob, triggers download `nexus-backup-YYYY-MM-DD.json`.
- `NEXUS_BACKUP.importJSON(jsonString)` → parses, validates, writes to localStorage, and fires storage event.

### Cloud Delete Propagation (`sync.js`)

`window.NexusSync.remove(key)` deletes the local copy, cancels its queued writes, clears the cloud row (`set_state` with `p_data: null`) and records a tombstone in `nexus_deletions_v1`. Every device reads that log before hydrating or backfilling, so it deletes its own copy and never re-inserts it from legacy data. A local write or backup restore newer than the tombstone wins and removes the tombstone. `load()` resolves `{ deleted: true, data: null }` for tombstoned keys, `hydrate()` returns `null` instead of merging, and `restore()` treats a `null` backup value as a deletion.

The log is re-read on focus, on `online`, and when a tab becomes visible (15s TTL). When applying tombstones removes local keys, `sync.js` dispatches a deferred `nexus:sync-deleted` event on `window` with `detail.keys`, so an already-open page redraws without a reload. Pages that render tracker data listen for it — keep that listener when adding a new synced page.

### Web Audio Chime & Haptics (`topbar.js`)

`window.nexusChime()`: Synthesizes a dual-tone crystal bell (`880Hz → 1320Hz`) with zero external assets, paired with `navigator.vibrate([80, 40, 100])`.

### Cross-App XP Synergy

- **Habits → Grind:** When all daily habits in `health.html` are completed, automatically awards `+25 XP` (`focus` category) to `grind_log_v1` and chimes.
- **Workout → Grind:** When a workout in `gym.html` is marked Done, automatically awards `+50 XP` (`fitness` category) to `grind_log_v1` and chimes.
- **Bedtime Stretch → Grind:** When the full 12-pose bedtime stretch routine in `gym.html` is completed, automatically awards `+25 XP` (`wellness` category) to `grind_log_v1` (once per day).

---

## Routing (`vercel.json`)

```json
{
  "buildCommand": "node scripts/build.js",
  "outputDirectory": "dist",
  "cleanUrls": true,
  "trailingSlash": false,
  "rewrites": [
    { "source": "/",        "destination": "/src/pages/index.html" },
    { "source": "/health",  "destination": "/src/pages/health.html" },
    { "source": "/gym",     "destination": "/src/pages/gym.html" },
    { "source": "/grind",   "destination": "/src/pages/grind-log.html" },
    { "source": "/skills",  "destination": "/src/pages/progression-tab.html" }
  ]
}
```
