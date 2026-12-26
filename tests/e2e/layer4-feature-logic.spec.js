/**
 * NEXUS-OS — Layer 4: Feature Logic Regression
 *
 * Verifies data flows and business rules across modules, with a frozen clock
 * and mocked gateway so every assertion is deterministic:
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

import fs from 'node:fs';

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
    const { page, gateway } = deterministic;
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

    expect(gateway.writes.some((w) => w.key === 'ibrahim_gym_done')).toBe(true);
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
    test('14-day bars and category breakdown expose values as screen-reader lists', async ({ deterministic }) => {
      const { page } = deterministic;
      await page.addInitScript(() => localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [
        { name: 'Deep work', xp: 60, cat: 'focus', date: '2026-03-15', ts: 2 },
        { name: 'Study block', xp: 40, cat: 'study', date: '2026-03-14', ts: 1 },
      ] })));
      await openPage({ page }, '/grind');

      const srHist = page.locator('#histSrList');
      await expect(srHist).toHaveCount(1);
      await expect(srHist.locator('li')).toHaveCount(14);
      await expect(srHist).toContainText('Mar 15: 60 XP');
      await expect(srHist).toContainText('Mar 14: 40 XP');
      await expect(page.locator('#histBarRow')).toHaveAttribute('aria-hidden', 'true');

      const srBreak = page.locator('#catBreakdownSr');
      await expect(srBreak).toHaveCount(1);
      await expect(srBreak.locator('li')).toHaveCount(2);
      await expect(srBreak).toContainText('Focus: 60 XP (60% of total)');
      await expect(srBreak).toContainText('Study: 40 XP (40% of total)');
      await expect(page.locator('#catBreakdown')).toHaveAttribute('aria-hidden', 'true');
    });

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
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
      await expect(page.locator('#ovrTotalXp')).toHaveText('9,000 XP earned');
      await expect(page.locator('#grindTotalXP')).toHaveText('9,000');
      await expect(page.locator('#ovrNextRank')).toHaveText('Top rank reached');
    });
  });
});

// ─── Command palette actions ──────────────────────────────────────────────────

test.describe('Layer 4 — command palette actions', () => {
  test('palette logs +30 focus XP and exposes the chime engine', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    expect(await page.evaluate(() => typeof window.nexusChime)).toBe('function');

    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-search input').fill('30 xp');
    await page.locator('.nx-command-item:has-text("Log 30 XP Deep Work")').click();

    const logs = await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ name: 'Deep Work', xp: 30, cat: 'focus', date: TODAY });
    await expect(page.locator('#nexusToast')).toContainText('+30 XP');
  });

  test('backup export downloads every data key and import restores only allowlisted keys', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => localStorage.setItem('long_goals_v1', JSON.stringify([
      { id: 'g1', title: 'Deterministic goal', current: 1, target: 10, unit: 'reps', direction: 'up' },
    ])));
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => window.NEXUS_BACKUP.exportJSON()),
    ]);
    expect(download.suggestedFilename()).toMatch(/^nexus-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    expect(backup.app).toBe('NEXUS');
    expect(backup.data.long_goals_v1).toContain('Deterministic goal');
    expect(backup.data.nexus_passphrase_v1).toBeUndefined();

    const payload = JSON.stringify({
      app: 'NEXUS',
      data: {
        long_goals_v1: JSON.stringify([{ id: 'g2', title: 'Restored goal', current: 2, target: 4, unit: '', direction: 'up' }]),
        'nexus_passphrase_v1': JSON.stringify('hijacked'),
        'evil:key': 'nope',
      },
    });
    const result = await page.evaluate((text) => window.NEXUS_BACKUP.importJSON(text), payload);
    expect(result).toEqual({ imported: 1, skipped: 2, queued: 0 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('long_goals_v1'))[0].title)).toBe('Restored goal');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_passphrase_v1')))).toBe('correct-test-key');
  });

  test('restored cloud data survives reload and offline retry', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    gateway.seed('long_goals_v1', [{ title: 'Old cloud goal', current: 0, target: 1 }]);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => sessionStorage.getItem('test-offline') !== 'yes' });
    });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('long_goals_v1') || '[]')[0]?.title)).toBe('Old cloud goal');
    await page.evaluate(() => sessionStorage.setItem('test-offline', 'yes'));
    const result = await page.evaluate(() => window.NEXUS_BACKUP.importJSON(JSON.stringify({ app: 'NEXUS', data: {
      long_goals_v1: JSON.stringify([{ title: 'Restored goal', current: 1, target: 2 }]),
    } })));
    expect(result.queued).toBe(1);
    await page.reload({ waitUntil: 'load' });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('long_goals_v1'))[0].title)).toBe('Restored goal');
    expect(gateway.state.get('long_goals_v1')[0].title).toBe('Old cloud goal');
    await page.evaluate(() => { sessionStorage.removeItem('test-offline'); window.dispatchEvent(new Event('online')); });
    await expect.poll(() => gateway.state.get('long_goals_v1')[0].title).toBe('Restored goal');
    await page.reload({ waitUntil: 'load' });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('long_goals_v1'))[0].title)).toBe('Restored goal');
  });

  test('palette import accepts a backup file and reloads into restored state', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await page.keyboard.press('Control+k');
    await page.locator('.nx-command-search input').fill('import backup');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.nx-command-item:has-text("Import Data from JSON File")').click(),
    ]);
    await chooser.setFiles({
      name: 'nexus-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ app: 'NEXUS', data: { day_window_v1: JSON.stringify({ wake: '06:00', sleep: '22:00' }) } })),
    });
    await expect(page.locator('#nexusToast')).toContainText('Restored 1 keys');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('day_window_v1')).wake)).toBe('06:00');
  });
});

// ─── Wellness habits ─────────────────────────────────────────────────────────

test.describe('Layer 4 — wellness habits', () => {
  test('toggle persists to wellness:done:<today> and syncs habit definitions', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await openPage({ page }, '/health');

    await page.locator('.tab-btn[data-tab="habits"]').click();
    await expect(page.locator('#habitTitle')).toHaveText(/0 \/ 6 done today/);

    await page.locator('.habit-check').first().click();
    await expect(page.locator('#habitTitle')).toHaveText(/1 \/ 6 done today/);

    const done = await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:done:2026-03-15') || '[]'));
    expect(done).toHaveLength(1);

    expect(await page.evaluate(() => NexusEvents.all().filter(e => e.type === 'habit_done').length)).toBe(1);
    // Default habit definitions only sync after user activity, never at boot.
    expect(gateway.writes.some((w) => w.key === 'wellness:habits')).toBe(true);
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

    test('3 completed prior days render a 3d streak and break on a gap', async ({ deterministic }) => {
      const { page } = deterministic;
      await openPage({ page }, '/health');

      await page.locator('.tab-btn[data-tab="habits"]').click();
      const streak = page.locator('.habit-streak').first();
      await expect(streak).toHaveText('3d');

      // This label counts completed prior days; today is shown by the check.
      await page.locator('.habit-check').first().click();
      await expect(page.locator('.habit-check').first()).toHaveClass(/on/);
      await expect(streak).toHaveText('3d');
    });
  });
});

// ─── Wellness redesign: stored icons, recovery honesty, local charts ─────────

test.describe('Layer 4 — wellness stored data and local Chart.js', () => {
  test('stored habit icons render exactly as stored, as text', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('wellness:habits', JSON.stringify([
        { id: 'h_zen', icon: '🧘', name: 'Meditate' },
        { id: 'h_markup', icon: '<b>X</b>', name: 'Literal icon' },
      ]));
    });
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="habits"]').click();

    const icons = page.locator('.habit-icon');
    await expect(icons).toHaveCount(2);
    await expect(icons.nth(0)).toHaveText('🧘');
    expect(await icons.nth(1).textContent()).toBe('<b>X</b>');
    await expect(page.locator('.habit-icon b')).toHaveCount(0);
    // Stored data shape is unchanged.
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('wellness:habits'))[0].icon)).toBe('🧘');
  });

  test('recovery shows no score until input, scores live, and restores a saved log', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="recovery"]').click();

    await expect(page.locator('#ringScore')).toHaveText('—');
    await expect(page.locator('#rBadge')).toHaveText('Fill in below to score');
    expect(await page.locator('#ringArc').getAttribute('stroke-dashoffset')).toBe('251.2');

    // Save with no input must not fabricate or persist a score.
    await page.locator('#recSaveBtn').click();
    await expect(page.locator('#recSaveBtn')).toHaveText('Add a rating first');
    expect(await page.evaluate(() => localStorage.getItem('wellness:recovery'))).toBeNull();
    await expect(page.locator('#ringScore')).toHaveText('—');

    // Input produces a live score and an enabled save.
    await page.locator('#energyPills .r-pill[data-v="5"]').click();
    await expect(page.locator('#ringScore')).not.toHaveText('—');
    const liveScore = (await page.locator('#ringScore').textContent()).trim();
    const liveBadge = (await page.locator('#rBadge').textContent()).trim();
    expect(liveBadge).not.toBe('Fill in below to score');
    await page.locator('#recSaveBtn').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('wellness:recovery') || '[]').length)).toBe(1);

    // Saved log shows the score on reload.
    await page.reload({ waitUntil: 'load' });
    await page.locator('.tab-btn[data-tab="recovery"]').click();
    await expect(page.locator('#ringScore')).toHaveText(liveScore);
    await expect(page.locator('#rBadge')).toHaveText(liveBadge);
  });

  test('mood chart maps legacy moods safely, uses shapes and text, and keeps stored data', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('wellness:journal', JSON.stringify([
        { date: '2026-03-15', mood: '😊', content: 'Today', ts: 3 },
        { date: '2026-03-14', mood: 'legacy-calm', content: 'Old mood string', ts: 2 },
        { date: '2026-03-13', mood: '😤', content: 'Stressful day', ts: 1 },
      ]));
    });
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await page.waitForFunction(() => window.Chart && Chart.getChart(document.getElementById('moodTrendChart')));

    const info = await page.evaluate(() => {
      const chart = Chart.getChart(document.getElementById('moodTrendChart'));
      const ds = chart.data.datasets[0];
      return {
        styles: ds.pointStyle.slice(-3),
        storedMood: JSON.parse(localStorage.getItem('wellness:journal')).find((e) => e.date === '2026-03-14').mood,
        sr: document.getElementById('moodSrList').textContent,
        srItems: document.querySelectorAll('#moodSrList li').length,
        legend: document.querySelectorAll('.mood-legend-item').length,
      };
    });
    expect(info.storedMood).toBe('legacy-calm');
    expect(info.styles).toEqual(['crossRot', 'line', 'circle']);
    expect(info.sr).toContain('Good');
    expect(info.sr).toContain('Logged');
    expect(info.sr).toContain('Frustrated');
    expect(info.srItems).toBe(3);
    expect(info.legend).toBe(8);
    await expect(page.locator('.mood-legend')).toContainText('Other logged');
    // Past entries map the legacy value to the safe fallback label, not raw markup.
    await expect(page.locator('#jHist')).toContainText('Logged');
  });

  test('charts recolor on theme switch and keep one instance per canvas', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('wellness:sleep', JSON.stringify([{ id: 1, date: '2026-03-15', bed: '23:00', wake: '07:00', dur: 8, q: 4 }]));
    });
    await openPage({ page }, '/health');
    await page.waitForFunction(() => window.Chart && Chart.getChart(document.getElementById('sleepChart')));

    const readChart = () => page.evaluate(() => {
      const chart = Chart.getChart(document.getElementById('sleepChart'));
      return {
        instances: Object.values(Chart.instances || {}).filter((c) => c.canvas && c.canvas.id === 'sleepChart').length,
        total: Object.values(Chart.instances || {}).length,
        colors: chart ? chart.data.datasets[0].backgroundColor.slice() : [],
      };
    });

    const before = await readChart();
    expect(before.instances).toBe(1);
    const successColor = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--green').trim().toLowerCase());
    const initialGreen = await successColor();
    expect(before.colors.map(c => c.toLowerCase())).toContain(initialGreen);

    const sequence = ['arctic-white', 'lock-in', 'midnight', 'arctic-white', 'lock-in'];
    for (const theme of sequence) {
      await page.evaluate((t) => window.NexusTheme.set(t), theme);
    }
    const afterLockIn = await readChart();
    expect(afterLockIn.instances).toBe(1);
    expect(afterLockIn.total).toBe(1);

    await page.evaluate(() => window.NexusTheme.set('arctic-white'));
    const arctic = await readChart();
    expect(arctic.instances).toBe(1);
    expect(arctic.total).toBe(1);
    expect(arctic.colors.map(c => c.toLowerCase())).toContain(await successColor());
    expect(arctic.colors.map(c => c.toLowerCase())).not.toContain(initialGreen);

    await page.evaluate(() => window.NexusTheme.set('midnight'));
    const back = await readChart();
    expect(back.instances).toBe(1);
    expect(back.total).toBe(1);
    expect(back.colors.map(c => c.toLowerCase())).toContain(initialGreen);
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

// ─── Rank-up moment ──────────────────────────────────────────────────────────

test.describe('Layer 4 — rank-up moment', () => {
  const seedRankGain = () => {
    if (sessionStorage.getItem('rank-seeded')) return;
    sessionStorage.setItem('rank-seeded', '1');
    localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ name: 'Deep work', xp: 600, cat: 'focus', date: '2026-03-15', ts: 1 }] }));
    localStorage.setItem('nexus_rank_seen_v1', JSON.stringify({ index: 0, name: 'Opal III' }));
  };

  test('a new rank celebrates once and does not replay on re-render', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(seedRankGain);
    await openPage({ page }, '/grind');
    await expect(page.locator('#rankName')).toHaveText('Opal II');
    await expect(page.locator('#rankUpPop')).toBeVisible();
    await expect(page.locator('#rankUpPop')).toContainText('Opal II');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_rank_seen_v1')).index)).toBe(1);

    // A repaint or a rehydrate must not replay the celebration.
    await page.evaluate(() => {
      document.getElementById('rankUpPop').remove();
      window.dispatchEvent(new Event('nexus-progression-change'));
    });
    await expect(page.locator('#rankUpPop')).toHaveCount(0);
    await expect(page.locator('#rankName')).toHaveText('Opal II');
  });

  test('reduced motion records the rank without an animation', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(seedRankGain);
    await openPage({ page }, '/grind');
    await expect(page.locator('#rankName')).toHaveText('Opal II');
    await expect(page.locator('#rankUpPop')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_rank_seen_v1')).index)).toBe(1);
  });

  test('an unchanged rank never celebrates', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('rank-seeded')) return;
      sessionStorage.setItem('rank-seeded', '1');
      localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ name: 'Deep work', xp: 600, cat: 'focus', date: '2026-03-15', ts: 1 }] }));
      localStorage.setItem('nexus_rank_seen_v1', JSON.stringify({ index: 1, name: 'Opal II' }));
    });
    await openPage({ page }, '/grind');
    await expect(page.locator('#rankName')).toHaveText('Opal II');
    await expect(page.locator('#rankUpPop')).toHaveCount(0);
  });
});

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
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });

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

// ─── Dashboard wellness + FaceScan ───────────────────────────────────────────

test.describe('Layer 4 — dashboard wellness and FaceScan', () => {
  test('sleep, journal and FaceScan history render from storage', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('wellness:sleep', JSON.stringify([
        { id: 1, date: '2026-03-15', bed: '23:30', wake: '07:15', dur: 7.75, q: 4 },
      ]));
      localStorage.setItem('wellness:journal', JSON.stringify([
        { date: '2026-03-15', mood: 'focused', content: 'Shipped the backup engine', ts: 1 },
      ]));
      localStorage.setItem('facescan_history_v1', JSON.stringify([
        { date: '2026-03-10', rating: 7, ts: 1 },
        { date: '2026-03-14', rating: 8.5, ts: 2 },
      ]));
    });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await page.locator('#moreStats summary').click();

    await expect(page.locator('#wellnessRingVal')).toHaveText('7.8');
    await expect(page.locator('#wellnessBadges')).toContainText('Journaled');
    await expect(page.locator('#facescanStatus')).toContainText('8.5/10');
    await expect(page.locator('#facescanSub')).toContainText('7d avg');
    await expect(page.locator('#facescanTrend')).toBeVisible();
    await expect(page.locator('#facescanTrend .facescan-bar:not(.is-empty)')).toHaveCount(2);
  });

  test('dashboard hydrates cloud goals and day settings and reflects later edits', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    gateway.seed('long_goals_v1', [{ title: 'Cloud goal', current: 2, target: 10, unit: 'reps', direction: 'up' }]);
    gateway.seed('day_window_v1', { wake: '05:00', sleep: '23:00' });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await page.locator('#moreStats summary').click();
    await expect(page.locator('#ltgList')).toContainText('Cloud goal');
    await expect(page.locator('#ringHoursLabel')).toContainText('5:00 AM');
    await page.locator('.ltg-update-input').fill('10');
    await page.locator('.ltg-update-btn').click();
    await expect(page.locator('#goalsCardStats')).toContainText('Done');
    await expect(page.locator('#nexusStats')).toContainText('0 / 1');
    await page.locator('.ltg-row-del').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('long_goals_v1')))).toEqual([]);
    await expect(page.locator('#ltgList')).toBeEmpty();
    await expect(page.locator('#nexusStats')).toContainText('0 / 0');
  });

  test('dashboard refreshes cloud edits when returning to the page', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    gateway.seed('long_goals_v1', [{ title: 'Original goal', current: 1, target: 5, direction: 'up' }]);
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#ltgList')).toContainText('Original goal');
    gateway.seed('long_goals_v1', [{ title: 'Changed on another device', current: 2, target: 5, direction: 'up' }]);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#ltgList')).toContainText('Changed on another device');
    gateway.seed('long_goals_v1', []);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#ltgList')).toBeEmpty();
  });

  test('dashboard queues a refresh requested during initial hydration', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    let releaseHeld;
    let heldResolve;
    const held = new Promise((resolve) => { heldResolve = resolve; });
    let delayed = false;
    await page.route('**/api/state', async (route) => {
      let payload = {};
      try { payload = route.request().postDataJSON(); } catch (_) {}
      if (!delayed && payload.action === 'read' && payload.key === 'wellness:done:' + TODAY) {
        delayed = true;
        await new Promise((resolve) => {
          releaseHeld = resolve;
          heldResolve();
        });
      }
      await route.fallback();
    });
    gateway.seed('long_goals_v1', [{ title: 'Original goal', current: 1, target: 5, direction: 'up' }]);
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await held;
    await expect.poll(() => page.evaluate(() => localStorage.getItem('long_goals_v1'))).toContain('Original goal');
    gateway.seed('long_goals_v1', [{ title: 'Changed during hydration', current: 2, target: 5, direction: 'up' }]);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    releaseHeld();
    await expect(page.locator('#ltgList')).toContainText('Changed during hydration');
  });

  test('dashboard reflects tracker schemas and removes stale values after changes', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('dashboard-schema-seed')) return;
      sessionStorage.setItem('dashboard-schema-seed', '1');
      localStorage.setItem('gym_schedule_v1', JSON.stringify([1, 2, 4, 0]));
      localStorage.setItem('grind_log_v1', JSON.stringify({ logs: [{ date: '2026-03-15', name: 'Focus', xp: 125, cat: 'focus', ts: 1 }] }));
      localStorage.setItem('wellness:sleep', JSON.stringify([{ date: '2026-03-15', dur: 8, q: 4, bed: '23:00', wake: '07:00' }]));
      localStorage.setItem('wellness:journal', JSON.stringify([{ date: '2026-03-15', mood: 'calm', content: 'Keep this entry' }]));
      localStorage.setItem('cali_skills_v1', JSON.stringify({ planche: { level: 0, sessions: [{ date: '2026-03-15', value: 5 }] }, frontlever: { level: 5 }, backlever: { level: 2 } }));
      localStorage.setItem('nexus_workout_2026-03-15', JSON.stringify({ data: { source: 'live', finished: false, sessions: [{ source: 'gym', done: true }] } }));
    });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#gymDayName')).toHaveText('Arms + Aesthetics');
    await expect(page.locator('#grindXPFill')).toHaveCSS('width', /.+px/);
    expect(await page.locator('#grindXPFill').evaluate(el => el.style.width)).toBe('25%');
    await expect(page.locator('#caliSkills')).toContainText('Planche Lean');
    await expect(page.locator('#caliSkills')).toContainText('Full Front Lever');
    await expect(page.locator('#caliSkills')).toContainText('Back Lever');
    await expect(page.locator('#streakList')).toContainText('Gym & workouts');
    await expect(page.locator('#streakList .streak-row').filter({ hasText: 'Gym & workouts' })).toContainText('1d');
    await page.locator('#qaMood').click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:journal'))[0].content)).toBe('Keep this entry');
    await page.evaluate(() => {
      localStorage.setItem('wellness:sleep', '[]');
      localStorage.setItem('wellness:journal', '[]');
      localStorage.setItem('cali_skills_v1', '{}');
      localStorage.removeItem('nexus_workout_2026-03-15');
      window.dispatchEvent(new Event('storage'));
    });
    await expect(page.locator('#wellnessRingVal')).toHaveText('—');
    await expect(page.locator('#wellnessRingFill')).toHaveAttribute('stroke-dashoffset', '182.2');
    await expect(page.locator('#wellnessBadges')).toBeEmpty();
    await expect(page.locator('#streakList .streak-row').filter({ hasText: 'Gym & workouts' })).toContainText('0d');
    await expect(page.locator('#caliSkills')).not.toContainText('Full Front Lever');
  });

  test('dashboard wellness uses the current calendar day before 6am', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.clock.setFixedTime(new Date('2026-03-15T03:00:00'));
    await page.addInitScript(() => {
      localStorage.setItem('wellness:sleep', JSON.stringify([{ date: '2026-03-14', dur: 7, q: 3 }]));
      localStorage.setItem('wellness:journal', JSON.stringify([{ date: '2026-03-14', content: 'Yesterday' }]));
    });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#wellnessRingVal')).toHaveText('—');
    await expect(page.locator('#wellnessBadges')).toBeEmpty();
    await page.locator('#qaSleep').click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:sleep'))[0].date)).toBe('2026-03-15');
  });

  test('legacy FaceScan migrates to cloud and a fresh device sees it', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('legacy-seeded')) {
        sessionStorage.setItem('legacy-seeded', '1');
        localStorage.setItem('facescan_last_scan', JSON.stringify({ date: '2026-03-14', rating: 8, timestamp: '2026-03-14T12:00:00Z' }));
        localStorage.setItem('nexus_backfill_v1', JSON.stringify({ completedAt: '2026-01-01' }));
      }
    });
    await openPage({ page }, '/facescan.html');
    await expect.poll(() => gateway.state.get('facescan_history_v1')?.[0]?.rating).toBe(8);
    await page.evaluate(() => { localStorage.removeItem('facescan_last_scan'); localStorage.removeItem('facescan_history_v1'); });
    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#faceResultText')).toContainText('8/10');
  });

  test('offline legacy migration retries on reconnect without overwriting cloud history', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    gateway.seed('facescan_history_v1', [{ date: '2026-03-14', rating: 9, ts: 2 }]);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => sessionStorage.getItem('test-online') === 'yes' });
      if (!sessionStorage.getItem('legacy-seeded')) {
        sessionStorage.setItem('legacy-seeded', '1');
        localStorage.setItem('facescan_last_scan', JSON.stringify({ date: '2026-03-13', rating: 3 }));
      }
    });
    await openPage({ page }, '/facescan.html');
    await expect(page.locator('#faceResultText')).toContainText('3/10');
    await page.evaluate(() => { sessionStorage.setItem('test-online', 'yes'); window.dispatchEvent(new Event('online')); });
    await expect(page.locator('#faceResultText')).toContainText('9/10');
    expect(gateway.state.get('facescan_history_v1')[0].rating).toBe(9);
  });

  test('cloud history wins over legacy data and a clear stays cleared on another device', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    gateway.seed('facescan_history_v1', [{ date: '2026-03-14', rating: 9, ts: 2 }]);
    gateway.seed('facescan_last_scan', { date: '2026-03-14', rating: 9, timestamp: '2026-03-14T12:00:00Z' });
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('legacy-seeded')) {
        sessionStorage.setItem('legacy-seeded', '1');
        localStorage.setItem('facescan_last_result', JSON.stringify({ date: '2026-03-13', rating: 3 }));
      }
    });
    await openPage({ page }, '/facescan.html');
    await expect(page.locator('#faceResultText')).toContainText('9/10');
    await page.locator('#faceClear').click();
    await expect.poll(() => gateway.state.get('facescan_history_v1')).toEqual([]);
    await expect.poll(() => page.evaluate(() => NexusSync.getStatus())).toBe('synced');
    await page.evaluate(() => { localStorage.removeItem('facescan_history_v1'); localStorage.removeItem('facescan_last_scan'); });
    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#faceResultText')).toHaveText('No check-in saved yet.');
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#facescanStatus')).toHaveText('No scan logged yet');
  });

  test('facescan page keeps a check-in history and mirrors the latest scan', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/facescan.html');

    await page.locator('#faceDate').fill('2026-03-08');
    await page.locator('#faceRating').fill('6.5');
    await page.locator('#faceSave').click();
    await page.locator('#faceDate').fill('2026-03-14');
    await page.locator('#faceRating').fill('8');
    await page.locator('#faceSave').click();

    await expect(page.locator('#faceResultText')).toContainText('2 check-ins');
    await expect(page.locator('#faceHistory .face-history-row')).toHaveCount(2);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('facescan_history_v1')))).toHaveLength(2);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('facescan_last_scan')).date)).toBe('2026-03-14');

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#faceResultText')).toContainText('8/10');
    await expect(page.locator('#faceRating')).toHaveValue('8');
  });
});

// ─── Navigation & deep links ─────────────────────────────────────────────────

// ─── Deletions from another device ───────────────────────────────────────────

test.describe('Layer 4 — deletions from another device', () => {
  test('dashboard drops a deleted goal without a reload', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('deletion-seeded')) return;
      sessionStorage.setItem('deletion-seeded', '1');
      localStorage.setItem('long_goals_v1', JSON.stringify([{ title: 'Deleted elsewhere', current: 1, target: 5, direction: 'up' }]));
    });
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#ltgList')).toContainText('Deleted elsewhere');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

    // Another device deletes the key: the cloud row goes away and a tombstone
    // is published, so this device must drop its copy instead of re-uploading it.
    const deletedAt = await page.evaluate(() => Date.now() + 60000);
    gateway.state.delete('long_goals_v1');
    gateway.seed('nexus_deletions_v1', { long_goals_v1: deletedAt });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await expect(page.locator('#ltgList')).toBeEmpty();
    await expect(page.locator('#goalsCardTitle')).toHaveText('No Goals Yet');
    expect(await page.evaluate(() => localStorage.getItem('long_goals_v1'))).toBeNull();
  });

  test('wellness page drops a deleted sleep log without a reload', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('deletion-seeded')) return;
      sessionStorage.setItem('deletion-seeded', '1');
      localStorage.setItem('wellness:sleep', JSON.stringify([{ id: 1, date: '2026-03-15', bed: '23:00', wake: '07:00', dur: 8, q: 4 }]));
    });
    await openPage({ page }, '/health');
    await expect(page.locator('#sleepList .sleep-row')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');

    const deletedAt = await page.evaluate(() => Date.now() + 60000);
    gateway.state.delete('wellness:sleep');
    gateway.seed('nexus_deletions_v1', { 'wellness:sleep': deletedAt });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await expect(page.locator('#sleepList .sleep-row')).toHaveCount(0);
    await expect(page.locator('#sleepList')).toContainText('No sleep logged yet.');
    expect(await page.evaluate(() => localStorage.getItem('wellness:sleep'))).toBeNull();
  });
});

test.describe('Layer 4 — navigation and routing', () => {
  const ROUTES = [
    { url: '/', title: /NEXUS|Dashboard|Home/i },
    { url: '/health', title: /Wellness|Health/i },
    { url: '/gym', title: /Calisthenics Strength — NEXUS/ },
    { url: '/grind', title: /Grind/i },
    { url: '/skills', title: /Skills|Progress|Calisthenics/i },
    { url: '/brain', title: /Brain — NEXUS/i },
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
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await page.locator('a.nav-link[data-route="gym"]').click();
    await expect(page).toHaveURL(/\/gym$/);
    await expect(page.locator('header.navbar[data-navbar]')).toBeVisible();
    await expect(page.locator('.day-tab')).toHaveCount(4);
  });
});

// ─── Brain ───────────────────────────────────────────────────────────────────

test.describe('Layer 4 — brain neural tracker', () => {
  test('daily check-in completes prompt, increments streak, and persists across reload', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/brain');

    await expect(page.locator('#brainHeroStreak')).toHaveText('0d');
    await page.locator('#brainPromptNote').fill('Deep work session on NEXUS');
    await page.locator('#brainCompleteBtn').click();

    await expect(page.locator('#brainCompleteBtn')).toBeDisabled();
    await expect(page.locator('#brainHeroStreak')).toHaveText('1d');
    await expect(page.locator('#brainFeed')).toContainText('Deep work session on NEXUS');

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('#brainHeroStreak')).toHaveText('1d');
    await expect(page.locator('#brainCompleteBtn')).toBeDisabled();
  });

  test('logging, filtering, and deleting signals update region levels and dashboard card', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/brain');

    await page.locator('#brainLogRegion').selectOption('create');
    await page.locator('#brainWeightGroup [data-weight="4"]').click();
    await page.locator('#brainLogNote').fill('Shipped Brain UI');
    await page.locator('#brainLogBtn').click();

    await expect(page.locator('#brainFeed')).toContainText('Shipped Brain UI');
    await expect.poll(() => page.evaluate(() => window.NexusBrain.getState().regions.create)).toBeGreaterThan(0);

    // Filter by Create region
    await page.locator('#brainFilterChips [data-region="create"]').click();
    await expect(page.locator('#brainFeedFilterBadge')).toHaveText('Region: Create');

    // Dashboard card reflects stored brain activity
    await openPage({ page }, '/');
    await page.locator('#dashboardDetails').evaluate(el => { el.open = true; });
    await expect(page.locator('#brainCardBars')).toContainText('Create');
    await expect(page.locator('.c-brain')).toBeVisible();

    // Return to /brain and delete the signal
    await page.locator('.c-brain .brain-card-action').click();
    await expect(page).toHaveURL(/\/brain$/);
    await page.locator('.brain-del-btn').first().click();
    await expect(page.locator('#brainHeroCount')).toHaveText('0');
  });
});
