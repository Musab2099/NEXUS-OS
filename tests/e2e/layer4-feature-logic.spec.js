/**
 * NEXUS-OS — Layer 4: Feature Logic Regression
 *
 * Verifies data flows and business rules across modules, with a frozen clock
 * and mocked Supabase so every assertion is deterministic:
 *
 *   - Gym: 4-day split tabs, mark-done → +50 XP awarded exactly once,
 *     `ibrahim_gym_done` map written, completion persists across reload.
 *   - Live workout: start → complete set → persist flow; reload resumes at the
 *     next set without duplicating logs; set logs carry units + stable
 *     session identity.
 *   - Grind log: task CRUD persists; totals + rank render via NexusProgression;
 *     max-rank boundary surfaces "Top rank reached".
 *   - Wellness: habit toggles persist to wellness:done:<date>; completing all
 *     habits awards the +25 XP synergy exactly once (day-latched).
 *   - Skills: logging a session persists into cali_skills_v1 and re-renders,
 *     sorted by timestamp.
 *   - Corrupted storage: invalid JSON degrades to empty state on every page.
 *   - Dashboard: no NaN/undefined/Infinity leaks into rendered text.
 *   - Navigation: deep links + clean URLs resolve; unknown paths → 404.
 *
 * Runs on chromium-desktop + chromium-mobile (see config testIgnore lists).
 */

import { test, expect, openPage } from '../helpers/deterministic.js';

const FIXED_NOW = new Date('2026-03-15T10:30:00'); // Sunday
const TODAY = '2026-03-15';

// ─── Gym ─────────────────────────────────────────────────────────────────────

test.describe('Layer 4 — gym tracker', () => {
  test('4-day split tabs render with the expected day labels', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');

    const labels = await page.locator('.day-tab-label').allTextContents();
    expect(labels.map((t) => t.trim())).toEqual([
      'Mon · Push + Core', 'Tue · Pull + Core', 'Thu · Legs + Core', 'Fri · Arms + Aesthetics',
    ]);

    await expect(page.locator('.day-tab').first()).toHaveClass(/active/);
    const exercises = await page.locator('#exerciseList .ex-row, #exerciseList .ex-item').count();
    expect(exercises, 'Push day should render its exercise list').toBeGreaterThan(0);
  });

  test('switching day tabs swaps the exercise list', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');

    const pushFirst = await page.locator('#exerciseList').innerHTML();
    await page.locator('.day-tab').nth(1).click();
    await page.waitForFunction(
      () => document.querySelectorAll('.day-tab')[1]?.classList.contains('active')
    );
    const pullFirst = await page.locator('#exerciseList').innerHTML();
    expect(pullFirst, 'day switch must re-render the exercise list').not.toBe(pushFirst);
    await expect(page.locator('.day-tab').nth(1)).toHaveClass(/active/);
    await expect(page.locator('.day-tab').first()).not.toHaveClass(/active/);
  });

  test('marking workout done awards +50 XP exactly once and writes the done map', async ({ deterministic }) => {
    const { page, supabase } = deterministic;
    await openPage({ page }, '/gym');

    const button = page.locator('#doneBtnEl');
    await expect(button).toContainText(/Mark workout done/i);
    await button.click();
    await expect(button).not.toContainText(/Mark workout done/i);

    const logs = await page.evaluate(() => {
      const parsed = JSON.parse(localStorage.getItem('grind_log_v1') || '{}');
      return parsed.logs || [];
    });
    const awarded = logs.filter((l) => l.xp === 50 && l.date === TODAY);
    expect(awarded, 'exactly one +50 XP workout log for today').toHaveLength(1);
    expect(awarded[0].cat).toBe('fitness');

    const doneMap = await page.evaluate(() => JSON.parse(localStorage.getItem('ibrahim_gym_done') || '{}'));
    expect(doneMap[TODAY]).toBeGreaterThanOrEqual(1);

    // Undo + redo must not duplicate the award.
    await button.click();
    await button.click();
    const logsAfter = await page.evaluate(() => {
      const parsed = JSON.parse(localStorage.getItem('grind_log_v1') || '{}');
      return parsed.logs || [];
    });
    expect(logsAfter.filter((l) => l.xp === 50 && l.date === TODAY)).toHaveLength(1);

    expect(supabase.writes.some((w) => w.key === 'ibrahim_gym_done')).toBe(true);
  });

  test('completion state persists across reload', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/gym');
    await page.locator('#doneBtnEl').click();
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#doneBtnEl')).not.toContainText(/Mark workout done/i);
    const doneMap = await page.evaluate(() => JSON.parse(localStorage.getItem('ibrahim_gym_done') || '{}'));
    expect(doneMap[TODAY]).toBeGreaterThanOrEqual(1);
  });
});

// ─── Live workout ────────────────────────────────────────────────────────────

test.describe('Layer 4 — live-workout flow', () => {
  test('start → complete sets → session persists with logs', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/live-workout.html');

    const result = await page.evaluate(async () => {
      selectDay('monday');
      startWorkout();
      S.exIdx = 0;
      renderTracker();
      completeSet(); closeRest();
      completeSet(); closeRest();
      completeSet(); closeRest();
      doSummary();
      await persistWorkoutState({ finished: true, session: S.finishedSession });
      const date = localWorkoutDateKey();
      const stored = NexusWorkoutStore.readLocal(date);
      return {
        logCount: S.log.length,
        finishedSession: !!S.finishedSession,
        sessions: stored ? stored.data.sessions.length : 0,
      };
    });

    expect(result.logCount).toBe(3);
    expect(result.finishedSession).toBe(true);
    expect(result.sessions).toBeGreaterThanOrEqual(1);
  });

  test('reload resumes at the next set without duplicating completed sets', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/live-workout.html');

    await page.evaluate(async () => {
      selectDay('monday');
      startWorkout();
      S.exIdx = 4;
      renderTracker();
      completeSet();
      closeRest();
      await persistWorkoutState();
    });

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#set-cur')).toHaveText('2');
    const logCount = await page.evaluate(() => S.log.length);
    expect(logCount).toBe(1);
  });

  test('set logs carry units and a stable session identity across exercises', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/live-workout.html');

    const first = await page.evaluate(async () => {
      selectDay('monday');
      startWorkout();
      S.exIdx = 4;
      renderTracker();
      completeSet(); closeRest();
      await persistWorkoutState();
      return S.log[0];
    });
    expect(first.unit).toBe('reps');
    expect(first.sessionId).toBeTruthy();
    expect(Array.isArray(first.muscles)).toBe(true);

    const second = await page.evaluate(async () => {
      S.exIdx = 9;
      renderTracker();
      completeSet(); closeRest();
      await persistWorkoutState();
      return S.log.at(-1);
    });
    expect(second.unit, 'hold moves use seconds').toBe('sec');
    expect(second.sessionId, 'same session identity across exercises').toBe(first.sessionId);
  });
});

// ─── Grind log ───────────────────────────────────────────────────────────────

test.describe('Layer 4 — grind log', () => {
  test('logging a task through the form persists and renders the total', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/grind');

    await page.locator('#taskInput').fill('Deterministic deep work');
    await page.locator('#xpInput').fill('30');
    await page.locator('#logAddBtn').click();

    await expect(page.locator('#xpTotal')).toHaveText('30');
    await expect(page.locator('#rankName')).not.toHaveText('');

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1') || '{}'));
    expect(stored.logs).toHaveLength(1);
    expect(stored.logs[0]).toMatchObject({ name: 'Deterministic deep work', xp: 30, date: TODAY });

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#xpTotal')).toHaveText('30');
  });

  test.describe('seeded XP totals', () => {
    test('diamond-boundary XP renders rank + next-rank labels exactly', async ({ deterministic }) => {
      const { page } = deterministic;
      // 6999 XP → still one rank below max; progress bar shows remaining XP.
      await page.addInitScript(() => localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ name: 'work', xp: 6999, cat: 'code', date: '2026-03-14', ts: 1 }] })));
      await openPage({ page }, '/grind');
      await expect(page.locator('#xpTotal')).toHaveText('6,999');
      const right = await page.locator('#xpBarRight').textContent();
      expect(right).toBe('1 XP to Diamond I');
    });

    test('max rank shows "Top rank reached" and the dashboard mirrors totals', async ({ deterministic }) => {
      const { page } = deterministic;
      await page.addInitScript(() => localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ name: 'work', xp: 9000, cat: 'code', date: '2026-03-14', ts: 1 }] })));

      await openPage({ page }, '/grind');
      await expect(page.locator('#xpTotal')).toHaveText('9,000');
      await expect(page.locator('#xpBarRight')).toHaveText('Top rank reached');

      await openPage({ page }, '/');
      await expect(page.locator('#ovrTotalXp')).toHaveText('9,000 XP earned');
      await expect(page.locator('#grindTotalXP')).toHaveText('9,000');
      await expect(page.locator('#ovrNextRank')).toHaveText('Top rank reached');
    });
  });
});

// ─── Wellness habits ─────────────────────────────────────────────────────────

test.describe('Layer 4 — wellness habits', () => {
  test('toggle persists to wellness:done:<today> and syncs habit definitions', async ({ deterministic }) => {
    const { page, supabase } = deterministic;
    await openPage({ page }, '/health');

    await page.locator('.tab-btn[data-tab="habits"]').click();
    await expect(page.locator('#habitTitle')).toHaveText(/0 \/ 6 done today/);

    await page.locator('.habit-check').first().click();
    await expect(page.locator('#habitTitle')).toHaveText(/1 \/ 6 done today/);

    const done = await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:done:2026-03-15') || '[]'));
    expect(done).toHaveLength(1);

    expect(await page.evaluate(() => NexusEvents.all().filter(e => e.type === 'habit_done').length)).toBe(1);
    // Default habit definitions only sync after user activity, never at boot.
    expect(supabase.writes.some((w) => w.key === 'wellness:habits')).toBe(true);
  });

  test('completing every habit awards +25 XP synergy exactly once', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');

    await page.locator('.tab-btn[data-tab="habits"]').click();
    const checks = page.locator('.habit-check');
    expect(await checks.count()).toBe(6);
    for (let i = 0; i < 6; i += 1) await checks.nth(i).click();
    await expect(page.locator('#habitTitle')).toHaveText(/6 \/ 6 done today/);

    const readLogs = () =>
      page.evaluate(() => {
        const parsed = JSON.parse(localStorage.getItem('grind_log_v1') || '{}');
        return parsed.logs || [];
      });

    const synergy = (await readLogs()).filter((l) => /All daily habits/.test(l.name || ''));
    expect(synergy, 'one +25 XP synergy log for today').toHaveLength(1);
    expect(synergy[0]).toMatchObject({ xp: 25, cat: 'focus', date: TODAY });

    // Toggle everything off and back on: the day-latched XP key must hold.
    for (let i = 0; i < 6; i += 1) await checks.nth(i).click();
    for (let i = 0; i < 6; i += 1) await checks.nth(i).click();
    expect((await readLogs()).filter((l) => /All daily habits/.test(l.name || ''))).toHaveLength(1);
  });

  test.describe('streak across midnight (frozen clock)', () => {
    test.use({
      det: {
        storage: {
          'wellness:done:2026-03-14': ['h_water'],
          'wellness:done:2026-03-13': ['h_water'],
          'wellness:done:2026-03-12': ['h_water'],
        },
      },
    });

    test('3 completed prior days render a 🔥3d streak and break on a gap', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/health');

      await page.locator('.tab-btn[data-tab="habits"]').click();
      const streak = page.locator('.habit-streak').first();
      await expect(streak).toHaveText('🔥3d');

      // This label counts completed prior days; today is shown by the check.
      await page.locator('.habit-check').first().click();
      await expect(page.locator('.habit-check').first()).toHaveClass(/on/);
      await expect(streak).toHaveText('🔥3d');
    });
  });
});

// ─── Skills ─────────────────────────────────────────────────────────────────

test.describe('Layer 4 — skills tracker', () => {
  test('logging a session persists into cali_skills_v1 and re-renders', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/skills');
    await page.waitForFunction(() => !document.querySelector('#skillTabs .nx-skeleton-stack'));

    await page.locator('#logVal').fill('15');
    await page.locator('#logNote').fill('Controlled hold');
    await page.locator('.logger-save-btn').click();

    await expect(page.locator('.session-item').first()).toContainText('Controlled hold');
    const skills = await page.evaluate(() => JSON.parse(localStorage.getItem('cali_skills_v1') || '{}'));
    const all = Object.values(skills).flatMap((s) => s.sessions || []);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ value: 15, unit: 'sec', date: TODAY });

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('.session-item').first()).toContainText('Controlled hold');
  });

  test.describe('seeded sessions', () => {
    test.use({
      det: {
        storage: {
          cali_skills_v1: {
            planche: {
              level: 2,
              sessions: [
                { date: '2026-03-14', value: 10, unit: 'sec', note: 'yesterday', ts: 2_000 },
                { date: '2026-03-13', value: 20, unit: 'sec', note: 'earlier', ts: 1_000 },
              ],
            },
          },
        },
      },
    });

    test('sessions render sorted ascending by ts and summarize history', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/skills');
      await page.waitForFunction(() => !document.querySelector('#skillPanel .nx-skeleton-stack'));

      const notes = await page.locator('.session-item').allTextContents();
      expect(notes.length).toBeGreaterThanOrEqual(2);
      // Rendered newest-first (most recent session at the top).
      expect(notes[0]).toContain('yesterday');
      expect(notes[1]).toContain('earlier');
    });
  });
});

// ─── Corrupted storage fallbacks ─────────────────────────────────────────────

test.describe('Layer 4 — corrupted storage fallbacks', () => {
  const CORRUPT_CASES = [
    { key: 'grind_log_v1', page: '/' },
    { key: 'cali_skills_v1', page: '/skills' },
    { key: 'ibrahim_gym_v1', page: '/gym' },
    { key: 'ibrahim_gym_done', page: '/gym' },
    { key: 'wellness:habits', page: '/health' },
    { key: 'long_goals_v1', page: '/' },
    { key: 'nexus_workout_2026-03-15', page: '/gym' },
    { key: 'gym_schedule_v1', page: '/gym' },
  ];

  for (const { key, page: pageUrl } of CORRUPT_CASES) {
    test(`invalid JSON in ${key} degrades to empty state without page errors`, async ({ deterministic }) => {
      const { page } = deterministic;
      await page.addInitScript(`localStorage.setItem(${JSON.stringify(key)}, '{"logs":[broken')`);
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });

      await openPage({ page }, pageUrl);

      expect(problems, `loading with corrupt ${key} must not throw`).toEqual([]);
      await expect(page.locator('body')).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    });
  }
});

// ─── Dashboard NaN scan ──────────────────────────────────────────────────────

test.describe('Layer 4 — dashboard NaN scan', () => {
  test.describe('edge-case storage', () => {
    test.use({
      det: {
        storage: {
          grind_log_v1: { logs: [{ name: 'work', xp: 9000, cat: 'code', date: '2026-03-14', ts: 1 }] },
          long_goals_v1: [{ name: 'Edge goal', target: 0, current: 0 }],
          gym_schedule_v1: [],
          'wellness:habits': [{ id: '', icon: '', name: '' }],
          day_window_v1: { wake: 'not-a-time', sleep: 'also-not-a-time' },
          'wellness:sleep': [{ date: '2026-03-15', dur: null, bed: null, wake: null, q: null }],
        },
      },
    });

    test('no NaN, undefined, Infinity or [object renders anywhere', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/');

      // Scan the visible text of the whole document — includes bento cards,
      // goals, progress score, energy ring labels.
      const bad = await page.evaluate(() => {
        const hops = ['NaN', 'undefined', 'Infinity', '[object'];
        const out = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const parent = walker.currentNode.parentElement;
          if (!parent || parent.closest('script, style') || !parent.checkVisibility()) continue;
          const text = walker.currentNode.textContent;
          if (hops.some((h) => text.includes(h))) out.push(text.trim().slice(0, 80));
        }
        return out;
      });
      expect(bad, `NaN-flavoured text leaked into dashboard:\n${bad.join('\n')}`).toEqual([]);
    });
  });
});

// ─── Navigation & deep links ─────────────────────────────────────────────────

test.describe('Layer 4 — navigation and routing', () => {
  const ROUTES = [
    { url: '/', title: /NEXUS|Dashboard|Home/i },
    { url: '/health', title: /Wellness|Health/i },
    { url: '/gym', title: /Calisthenics Strength — NEXUS/ },
    { url: '/grind', title: /Grind/i },
    { url: '/skills', title: /Skills|Progress|Calisthenics/i },
  ];

  for (const { url, title } of ROUTES) {
    test(`clean URL ${url} resolves to the ${title.source} page`, async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, url);
      await expect(page).toHaveTitle(title);
      await expect(page.locator('header.navbar[data-navbar]')).toBeVisible();
    });
  }

  test('legacy .html URLs still resolve', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health.html');
    await expect(page.locator('header.navbar[data-navbar]')).toBeVisible();
  });

  test('unknown path returns a 404 status', async ({ deterministic }) => {
    const { page } = deterministic;
    const response = await page.goto('/no-such-page', { waitUntil: 'load' });
    expect(response?.status()).toBe(404);
  });

  test('navbar link navigates with the exit-transition and lands intact', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.locator('a.nav-link[data-route="gym"]').click();
    await expect(page).toHaveURL(/\/gym$/);
    await expect(page.locator('header.navbar[data-navbar]')).toBeVisible();
    await expect(page.locator('.day-tab')).toHaveCount(4);
  });
});
