# NEXUS — Deep Cyber Amethyst

> **⚠️ Private Project — All Rights Reserved**
>
> This is a personal project by Ibrahim. It is **not** open source and is **not** licensed for reuse, redistribution, modification, or forking. Please do not copy, clone, or repurpose this code without explicit permission.

Ibrahim's personal operating system — eight focused surfaces, one cohesive interface, zero subscriptions, zero frameworks.

Everything runs in the browser. Data lives in `localStorage` first (instant, offline-first), and optionally mirrors to a Supabase cloud database so phone and laptop stay in sync within about a second of each other. No runtime dependencies, no bundler.

---

## Color Scheme — Deep Cyber Amethyst

All CSS custom properties are defined in `src/styles/themes.css` and are consistent across every app.

| Token | Value | Used For |
|---|---|---|
| `--bg` | `#07051A` | Global background |
| `--card` | `rgba(14,10,42,0.48)` | Card surfaces |
| `--border` | `rgba(167,139,250,0.15)` | Card outlines, dividers |
| `--bdr-hov` | `rgba(167,139,250,0.32)` | Active borders, focused inputs |
| `--a1` (`--amethyst`) | `#7C3AED` | Gradient start, primary accent |
| `--a2` (`--indigo`) | `#A78BFA` | Mid-spectrum accent |
| `--a3` (`--magenta`) | `#D946EF` | Gradient end, highlights |
| `--t1` | `#EDE9FE` | Primary text |
| `--t2` | `rgba(212,205,255,0.88)` | Secondary text |
| `--t3` | `rgba(139,126,200,0.78)` | Muted labels |
| `--push` | `#D946EF` | Day A color (Push + Planche) |
| `--pull` | `#A78BFA` | Day B color (Pull + Front Lever) |
| `--legs` | `#7C3AED` | Day C color (Handstand + Core) |
| `--core` | `#5B4E8C` | Day D color (Legs + Conditioning) |

Primary gradient: `linear-gradient(135deg, #7C3AED 0%, #A855F7 45%, #D946EF 100%)`

---

## The Apps

### 🎯 Goals & Command Center — `src/pages/index.html`
Home screen and command center.

- **Energy ring** — circular day-progress indicator. Fill color interpolates across the amethyst→magenta spectrum as the day progresses. Wake/sleep times are user-configurable via the ⚙ gear button (saved to `day_window_v1`).
- **Quick actions** — "Lock in." log cards (Workout / Sleep / Mood) in a responsive 3-column grid, with per-day activity streaks that now include Bedtime Stretch.
- **App dock** — five tiles linking to every app with live stats pulled from `localStorage`.
- **Long-term goals** — add goals with a title, current value, target, unit, and direction (up = savings/reps, down = weight loss). Progress bar auto-calculates. Update current value inline at any time.

---

### 🧘 Wellness Hub — `src/pages/health.html`
Five tabs covering every daily health dimension.

- **😴 Sleep** — log bed time, wake time, and quality (1–5 stars). Auto-calculates duration. 7-day bar chart.
- **✅ Habits** — daily checklist with 6 defaults. Per-habit streak counter with 🔥 at 3+ days. Automatically grants **+25 XP** to Grind Log upon completing all daily habits.
- **⚡ Recovery** — six muscle soreness sliders (0–5), energy and stress ratings (1–5), 0–100 readiness score.
- **🌙 Dreams** — log type, technique, title, description. Tracks total, lucid count, lucid rate.
- **📓 Journal** — seven mood selectors, freeform textarea, autosaves 1.8s after you stop typing. Writes to `journal:entry:YYYY-MM-DD`.

---

### 🏋️ Calisthenics Strength — `src/pages/gym.html`
Four-day calisthenics-focused strength tracker.

- **Flexible 4-day split**:
  - 🔴 Day A: Push + Planche
  - 🔵 Day B: Pull + Front Lever
  - ⚫ Day C: Handstand + Core
  - 🟡 Day D: Legs + Conditioning
- **Rest Timer**: Circular countdown with presets (45/60/90s), warning state, and synthesized Web Audio chime (`880Hz → 1320Hz`) + haptic pulse on finish.
- **Bedtime Stretch 🌙**: Guided 12-pose parasympathetic recovery routine (~10 min) with an SVG ring-timer player, per-pose cues, daily progress bar, streak pill, and history strip. Completing the full routine awards **+25 XP** to Grind Log (once per day) and syncs across devices.
- **Grind XP Synergy**: Marking a workout as Done automatically rewards **+50 XP** to Grind Log.
- **Analytics**: 8-week consistency chart, 16-week training heatmap, weight trendline, nutrition diary, and body measurements.

---

### ⚡ Grind Log — `src/pages/grind-log.html`
Gamified productivity XP tracker.

- Log tasks across 6 categories: Code, Study, Fitness, Content, Focus, Other.
- 14-day XP bar chart with category distribution breakdown.
- Seven-tier rank ladder: Rookie → Grinder → Hustler → Focused → Elite → Ascendant → Legend.
- Real-time event receiver for cross-app XP rewards.

---

### 🤸 Calisthenics Skills — `src/pages/progression-tab.html`
Step-by-step progression tracker for six elite calisthenics skills.

- **Skills tracked**: Planche, Handstand, Front Lever, Muscle-Up, L-Sit, Back Lever.
- Horizontal visual stepper with ✓ (done), → (current), and ○ (locked) states.
- Session logger (hold times, reps, attempts) with sparkline trends and PR tags.

---

### 🪞 FaceScan — `src/pages/facescan.html`
Manual weekly check-in surface. Records a date and a 0–10 rating; no image is captured or uploaded. The latest rating feeds the dashboard's FaceScan card, and history persists to `facescan_history_v1`.

---

### 🎧 Live Workout — `src/pages/live-workout.html`
Set-by-set session logger with a rest timer. Each session is written through `NexusWorkoutStore` to `nexus_workout_YYYY-MM-DD`, so the gym tracker and dashboard read the same document.

---

## Power Features & Ecosystem Tools

### ⌘K Command Palette
Accessible on any page via `⌘K` (Mac) / `Ctrl+K` (Windows/Linux) or the `COMMAND` button in the topbar.
- Instant jump to every surface.
- Instant theme switcher (LOCK IN, NEXUS Dark, Arctic White, Focus).
- Quick actions: Log +30 XP Deep Work, Audio Chime test, 1-Click Backup / Restore.

### 💾 1-Click JSON Backup & Restore
Exposed globally as `window.NEXUS_BACKUP`:
- `window.NEXUS_BACKUP.exportJSON()`: Downloads a timestamped `.json` file of all your personal data.
- `window.NEXUS_BACKUP.importJSON(file)`: Restores your entire OS state instantly.

### 🔔 Web Audio Chime & Haptics Engine
Exposed globally as `window.nexusChime()`:
- Synthesizes a dual-tone crystal bell (`880Hz → 1320Hz`) in pure Web Audio (zero external audio files).
- Triggers tactile vibration patterns on mobile devices.

---

## File Structure

```
nexus/
├── src/
│   ├── pages/
│   │   ├── index.html           — Goals + energy ring (home screen)
│   │   ├── health.html          — Wellness hub (sleep, habits, recovery, dreams, journal)
│   │   ├── gym.html             — Calisthenics strength tracker + charts + schedule
│   │   ├── grind-log.html       — XP productivity tracker
│   │   ├── progression-tab.html — Calisthenics skill progressions
│   │   ├── facescan.html        — Weekly check-in history
│   │   ├── live-workout.html    — Set-by-set session logger
│   │   └── offline.html         — Service-worker fallback
│   ├── scripts/
│   │   ├── app.js               — First-paint theme + route bootstrap
│   │   ├── theme.js             — Theme registry, persistence, cross-tab sync
│   │   ├── topbar.js            — Static header wiring, chime, toast, backup engine
│   │   ├── animations.js        — Ambient motion engine + ⌘K palette
│   │   ├── sync.js              — Supabase sync transport, queue, tombstones
│   │   ├── events.js            — Append-only event log
│   │   ├── nexus-stats.js       — Shared XP / rank / OVR derivation
│   │   ├── progression.js       — Skill storage, rank ladder, rank-up overlay
│   │   ├── workout-persistence.js — Per-day workout documents
│   │   └── github-health.js     — Optional GitHub contribution panel
│   ├── styles/
│   │   ├── themes.css           — Theme tokens (LOCK IN, NEXUS Dark, Arctic White, Focus)
│   │   ├── style.css            — Global base + glassmorphism components
│   │   ├── liquid-amethyst.css  — Ambient lighting & glow orbs
│   │   └── animations.css       — Motion system, overlays, toasts
│   └── data/
│       └── manifest.json        — PWA manifest
├── api/state.js                 — Serverless gateway (holds the only Supabase credentials)
├── supabase/migrations/         — Schema + RLS
├── scripts/build.js             — Copy, service-worker generator, shipped-secret guard
├── tests/                       — unit/, e2e/ (nine layers), helpers/, server.cjs
├── docs/                        — Architecture, security, manual steps, skip audit
├── sw.js                        — Service worker template (build-generated cache + inventory)
├── vercel.json                  — Clean route rewrites
├── CLAUDE.md                    — Agent development guide
└── README.md                    — Public documentation
```

---

## Storage Keys

| App | Key | Contents |
|---|---|---|
| Goals | `long_goals_v1` | Array of goal objects |
| Goals | `day_window_v1` | Wake/sleep times for energy ring |
| FaceScan | `facescan_history_v1` | Weekly check-in history (`[{ date, rating, ts }]`) |
| FaceScan | `facescan_last_scan` | Latest check-in mirror (`{ date, rating, timestamp }`) |
| Wellness | `wellness:habits` | Habit item definitions |
| Wellness | `wellness:done:YYYY-MM-DD` | Array of completed habit IDs |
| Wellness | `wellness:sleep` | Sleep log entries |
| Wellness | `wellness:recovery` | Soreness, energy, stress |
| Wellness | `wellness:dreams` | Dream log entries |
| Wellness | `journal:entry:YYYY-MM-DD` | Daily journal entry |
| Gym | `ibrahim_gym_v1` | Workout logs, exercises, weight, nutrition |
| Gym | `ibrahim_gym_done` | Workouts completed per date map |
| Gym | `gym_pr_v1` | PR history per exercise |
| Gym | `gym_measurements_v1` | Body measurements |
| Gym | `gym_schedule_v1` | 4-day training schedule array |
| Gym | `ibrahim_stretch_v1` | Bedtime stretch logs per date (`{ done, checked, completedAt }`) |
| Grind | `grind_log_v1` | XP log entries (`{ logs: [{ id, updatedAt, name, xp, cat, date, ts }] }`) |
| Skills | `cali_skills_v1` | Per-skill level and session history |
| Workout | `nexus_workout_YYYY-MM-DD` | Per-day workout document (`{ data: { sessions, source, done } }`) |
| Events | `nexus_events_v1` | Append-only event log shared by every module |
| Sync | `nexus_sync_queue_v1`, `nexus_deletions_v1`, `nexus_item_deletions_v1`, `nexus_sync_written_v1`, `nexus_backfill_v1`, `nexus_passphrase_v1` | Pending writes, key and item tombstones, last-write map, backfill marker, device key |
| Global | `nexus-theme` | Active theme identifier (legacy `nexus_theme` still read) |

---

## Getting Started

### 1. Build & Local Dev
```bash
npm run build   # = node scripts/build.js
npm run dev     # build + serve dist/
```

### 2. Server-only cloud sync
Apply the existing `supabase/migrations/20261007000000_rls_passphrase_events.sql`, then `supabase/migrations/20261012000000_server_only_state.sql` as database owner. Set **server runtime environment variables** on Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and a long unique `NEXUS_SECRET` (at least 8 characters). Do not put service credentials in public assets. No database passphrase initialization is needed for the new transport.

`api/state.js` serves `POST /api/state`. Requests require `X-Nexus-Key` matching `NEXUS_SECRET`. JSON actions: `{ action: 'read', key }`, `{ action: 'write', key, data, insertOnly?: boolean }` (`data: null` deletes), `{ action: 'probe', key }`, `{ action: 'events_read', since?: ISO timestamp }`, and `{ action: 'events_append', events }`. Success is `{ data }`; failures are `{ error }`. Responses are never cached. The service role alone can execute the state/event RPCs; RLS has no allow policies.

Each browser prompts once for the device key and retains it in the existing `nexus_passphrase_v1` storage key for compatibility. Rejected keys are cleared, leave writes queued, and show **Locked**. Device storage and same-origin scripts can access this key; no brute-force throttling is claimed. The static `npm run dev` server does not execute Vercel functions: use a Vercel development runtime for real sync, or keep working locally/offline. Applying migrations and configuring/deploying Vercel are separate operations.

State and event tables deny direct anonymous/authenticated access. Event IDs are text, matching the client's deterministic IDs, and replay is idempotent. Original state documents remain intact. The migration is tested locally with PostgreSQL via PGlite; applying it to a live Supabase project is a separate operation.

### 3. Service Worker Cache
`npm run build` generates a `nexus-<content hash>` cache name and precache inventory from all shipped files. Missing local HTML, CSS, or manifest references fail the build. Serve `dist/`, not the source worker template. No manual version bumps are needed.

### 4. Required checks before pushing
```bash
npm --prefix tests install
cd tests && npx playwright install chromium webkit && cd ..
npm test
```
Root `npm test` runs the existing Node unit tests and the complete Playwright suite against a fresh build. Every human or agent push must follow a green run; do not skip tests. Browser tests isolate Supabase calls and external Chart.js/font requests from live services. No production state is used. The four themes are LOCK IN (`lock-in`), NEXUS Dark, Arctic White, and Focus (`periwinkle`). LOCK IN is a neutral black/white minimal theme. Existing devices switch to it once via `nexus_lock_in_migration_v1`; subsequent user choices persist normally. Live Workout retains its legacy IDs for the original three themes.

The suite includes all eight regression layers: page health, visual baselines, animation behavior, feature logic, RPC sync, real service-worker/offline behavior, measured performance budgets, and axe WCAG A/AA checks plus keyboard focus. Accessibility audits cover each page in the default theme on desktop Chromium, mobile Chromium, and mobile WebKit; they are not a certification of every tab, modal, or theme. Performance budgets are local mocked-network guardrails, not real-device or live-network benchmarks. Run an individual layer with `npm --prefix tests run test:pwa`, `test:performance`, or `test:a11y`.

Dashboard and Grind share `NexusStats.fromStorage` through `NexusProgression`. Editable tracker documents remain authoritative for undo/delete and configured targets; the append-only event log is an audit trail, not a substitute for current state.

For a deployed preview, run `BASE_URL=https://your-preview.vercel.app npm --prefix tests test` separately. A local pass is not verification of Vercel routing.
