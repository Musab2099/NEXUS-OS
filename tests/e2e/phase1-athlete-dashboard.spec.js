import { test, expect, openPage } from '../helpers/deterministic.js';

test.use({ actionTimeout: 30_000 });
test.beforeEach(async () => { test.setTimeout(60_000); });

const TODAY = '2026-03-15';

function oldGym(offset, logs) {
  const date = new Date(2026, 2, 15, 12);
  date.setDate(date.getDate() - offset);
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const session = { source: 'gym', sessionId: 'gym:0', dayIndex: 0, finished: true, done: true, log: logs };
  return [`nexus_workout_${key}`, { data: { finished: true, ...session, sessions: [session] } }];
}

const POPULATED = Object.fromEntries([
  oldGym(0, [
    { id: '0:0', reps: 8, weight: 60, source: 'gym', muscles: ['Chest', 'Shoulders', 'Triceps', 'Core'] },
    { id: '1:0', reps: 8, weight: 0, source: 'gym', muscles: ['Chest', 'Shoulders', 'Triceps', 'Core'] },
    { id: '2:0', reps: 0, weight: 0, source: 'gym', muscles: ['Chest'] },
    { id: 'bad', reps: 5, weight: 0, source: 'gym', muscles: ['Chest'] },
  ]),
  oldGym(2, [{ id: '0:0', reps: 10, weight: 50, source: 'gym', muscles: ['Chest'], muscleScope: 'exercise' }]),
]);

const SEED = {
  ...POPULATED,
  gym_measurements_v1: [
    { date: '2026-03-10', ts: 1773100000000, weightKg: 82.8 },
    { date: TODAY, ts: 1773500000000, weightKg: 82.4 },
    { date: TODAY, ts: 1773500001000, weightKg: 82.1 },
  ],
  'wellness:sleep': [{ id: 1, date: TODAY, dur: 7.8, q: 4 }],
  'wellness:recovery': [{ date: TODAY, score: 78 }],
  nexus_health_github_cache_v1: { data: { hrv: [{ date: TODAY, value: 68 }], rhr: [{ date: TODAY, value: 56 }] } },
  long_goals_v1: [{ title: 'Save for a laptop', current: 10, start: 0, target: 10, unit: '%', direction: 'up' }],
};

test.describe('Phase 1 athlete dashboard — pure helpers', () => {
  test.use({ det: { storage: {} } });

  test('maps old gym sets at read time and applies heat thresholds', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const result = await page.evaluate(() => {
      const D = window.NexusAthleteDashboard;
      const now = new Date('2026-03-15T10:30:00');
      const records = {
        'nexus_workout_2026-03-15': {
          data: {
            sessions: [
              { source: 'gym', dayIndex: 0, sessionId: 'gym:0', finished: true, log: [
                { id: '0:0', reps: 8, muscles: ['Back'] },
                { id: 'bad', reps: 8, muscles: ['Chest'] },
                { id: '2:0', reps: 8, isWarmup: true, muscles: ['Triceps'] },
              ] },
              { source: 'live', sessionId: 'live:new', log: [
                { exId: 'm1', set: 1, reps: 10, ts: 1, muscles: ['Delts', 'Lats'] },
                { exId: 'm1', set: 1, reps: 10, ts: 1, muscles: ['Delts', 'Lats'] },
              ] },
            ],
          },
        },
      };
      const keys = Object.keys(records);
      const storage = { length: keys.length, key: (i) => keys[i], getItem: (k) => records[k] ? JSON.stringify(records[k]) : null };
      const sameDay = D.appendWeightEntry(
        [{ date: '2026-03-15', ts: 1, weightKg: 82.4, note: 'keep' }],
        { date: '2026-03-15', ts: 2, weightKg: 82.1 }
      );
      return {
        canonical: D.canonicalMuscles(['Delts', 'Lats', 'Mystery']),
        old: D.oldGymMuscles(0, { id: '0:0' }),
        levels: [0, 1, 15, 16, 39, 40].map((n) => D.heatLevel(n)),
        summary: D.trainingSummary(storage, now),
        sameDay,
        latestWeight: D.latestWeight(sameDay),
        lowError: D.validateWeight('10', '2026-03-15', new Date('2026-03-15T10:00:00')).error,
      };
    });
    expect(result.canonical).toEqual(['Shoulders', 'Back']);
    expect(result.old).toEqual(['Chest', 'Triceps', 'Shoulders']);
    expect(result.levels).toEqual([0, 1, 1, 2, 2, 3]);
    expect(result.summary.totalWorkingSets).toBe(3);
    expect(result.summary.unclassifiedSets).toBe(1);
    expect(result.summary.groups.Chest.sets).toBe(1);
    expect(result.summary.groups.Shoulders.sets).toBe(2);
    expect(result.summary.groups.Back.sets).toBe(1);
    expect(result.sameDay).toHaveLength(2);
    expect(result.sameDay[0]).toMatchObject({ date: '2026-03-15', weightKg: 82.4, note: 'keep' });
    expect(result.latestWeight.weightKg).toBe(82.1);
    expect(result.lowError).toBe('Enter a weight between 20 and 400 kg.');
  });
});

test.describe('Phase 1 athlete dashboard — populated UI', () => {
  test.use({ det: { storage: SEED } });

  test('renders map, body stats, cache-only HRV/RHR, strength, mix and recent sessions', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await openPage({ page }, '/');
    await expect(page.locator('#mapTotal')).toHaveText('4');
    await expect(page.locator('#mapSessions')).toHaveText('2 sessions');
    await expect(page.locator('#muscleLegend .ad-muscle-row')).toHaveCount(11);
    await expect(page.locator('#muscleLegend .ad-muscle-row', { hasText: 'Chest' })).toContainText('2 sets');
    await expect(page.locator('#muscleLegend .ad-muscle-row', { hasText: 'Hamstrings' })).toContainText('Not trained');
    await expect(page.locator('#muscleMapNote')).toContainText('1 unclassified set is not shown.');
    await expect(page.locator('#bodyWeight')).toHaveText('82.1');
    await expect(page.locator('#bodyWeightMeta')).toHaveText('Latest · Mar 15');
    await expect(page.locator('#bodySleep')).toHaveText('7.8');
    await expect(page.locator('#bodyRecovery')).toHaveText('78');
    await expect(page.locator('#bodyHrv')).toHaveText('68');
    await expect(page.locator('#bodyHrvMeta')).toHaveText('Import cache · Mar 15');
    await expect(page.locator('#bodyRhr')).toHaveText('56');
    await expect(page.locator('.ad-body-note')).toContainText('local health import cache');
    await expect(page.locator('#strengthHeadline')).toContainText('Estimated 1RM');
    await expect(page.locator('#strengthBars .ad-bar')).toHaveCount(8);
    await expect(page.locator('#trainingMixDonut')).toHaveClass(/has-data/);
    await expect(page.locator('#recentSessions .ad-session-row')).toHaveCount(2);
    const visuals = await page.evaluate(() => {
      const b = document.querySelector('.athlete-backdrop');
      const s = getComputedStyle(b);
      return { fixed: s.position, opacity: Number(s.opacity), paths: b.querySelectorAll('svg path').length, font: document.fonts.check('16px Inter') };
    });
    expect(visuals.fixed).toBe('fixed');
    expect(visuals.opacity).toBeGreaterThan(0.4);
    expect(visuals.paths).toBeGreaterThan(8);
    expect(visuals.font).toBe(true);
    expect(problems()).toEqual([]);
  });
});

test.describe('Phase 1 athlete dashboard — empty UI', () => {
  test.use({ det: { storage: {} } });

  test('shows designed empty states without inventing data', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await openPage({ page }, '/');
    await expect(page.locator('#adContext')).toContainText('No working sets in the last 28 days.');
    await expect(page.locator('#mapSessions')).toHaveText('0 sessions');
    await expect(page.locator('.ad-map-svg .muscle-region[data-level="0"]')).toHaveCount(27);
    await expect(page.locator('#muscleLegend .ad-muscle-row', { hasText: 'Not trained' })).toHaveCount(11);
    await expect(page.locator('#bodyWeight')).toHaveText('—');
    await expect(page.locator('#bodyHrvMeta')).toHaveText('No import cache');
    await expect(page.locator('#recentSessions')).toContainText('No working sets logged yet.');
    await expect(page.locator('#trainingMixDonut')).toHaveClass(/is-empty/);
    expect(problems()).toEqual([]);
  });
});

test.describe('Phase 1 athlete dashboard — weight sheet', () => {
  test.use({ det: { storage: { gym_measurements_v1: [{ date: '2026-03-10', ts: 1773100000000, weightKg: 80.1, note: 'keep' }] } } });

  test('validates, appends through sync and latest entry per date wins', async ({ deterministic }) => {
    const { page, gateway, problems } = deterministic;
    await openPage({ page }, '/');
    await page.locator('#weightSheetOpen').click();
    await page.locator('#weightInput').fill('82.4');
    await page.locator('#weightSaveBtn').click();
    await expect(page.locator('#bodyWeight')).toHaveText('82.4');
    await expect.poll(() => gateway.state.get('gym_measurements_v1')?.length).toBe(2);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('gym_measurements_v1')));
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ date: '2026-03-10', weightKg: 80.1, note: 'keep' });
    expect(problems()).toEqual([]);
  });
});

test.describe('Phase 1 athlete dashboard — goals footer', () => {
  test.use({ det: { storage: {} } });

  test('goals footer is reachable from the sidebar link and manage focuses add', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await openPage({ page }, '/');
    if (await page.locator('a.nav-link[data-route="goals"]:visible').count() === 0) {
      await page.locator('[data-nav-more]').click();
    }
    await page.locator('a.nav-link[data-route="goals"]:visible').click();
    await expect(page).toHaveURL(/#goals-section$/);
    await expect(page.locator('#goals-section')).toBeVisible();
    await page.locator('#manageGoalsBtn').click();
    await expect(page.locator('#ltgAddBtn')).toBeFocused();
    expect(problems()).toEqual([]);
  });
});
