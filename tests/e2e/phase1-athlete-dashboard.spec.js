import { test, expect, openPage } from '../helpers/deterministic.js';
import { waitForAnimations } from '../helpers/index.js';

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

  test('maps every old gym split by exercise id and reads explicit exercise-level muscles', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const result = await page.evaluate(() => {
      const D = window.NexusAthleteDashboard;
      const old = {
        push: ['0:0', '1:0', '2:0', '3:0'].map((id) => D.oldGymMuscles(0, { id })),
        pull: ['0:1', '3:2'].map((id) => D.oldGymMuscles(1, { id })),
        legs: ['0:0', '1:0', '2:0', '3:0'].map((id) => D.oldGymMuscles(2, { id })),
        arms: ['0:0', '1:0', '2:0', '3:0'].map((id) => D.oldGymMuscles(3, { id })),
        invalid: [D.oldGymMuscles(4, { id: '0:0' }), D.oldGymMuscles(-1, { id: '0:0' }), D.oldGymMuscles(0, { id: 'bad' }), D.oldGymMuscles(0, { id: '9:0' }), D.oldGymMuscles(0, null)],
      };
      const records = {
        'nexus_workout_2026-03-15': {
          data: {
            sessions: [
              // An old quick log mislabels muscles; the read-time map must use the exercise id.
              { source: 'gym', dayIndex: 0, sessionId: 'gym:old', finished: true, log: [
                { id: '0:0', reps: 8, muscles: ['Back'] },
              ] },
              // A schema-2 log keeps its explicit exercise-level muscles.
              { source: 'gym', dayIndex: 0, sessionId: 'gym:new', muscleSchema: 2, finished: true, log: [
                { id: '0:0', reps: 8, muscles: ['Lats', 'Biceps'] },
              ] },
            ],
          },
        },
      };
      const keys = Object.keys(records);
      const storage = { length: keys.length, key: (i) => keys[i], getItem: (k) => records[k] ? JSON.stringify(records[k]) : null };
      const summary = D.trainingSummary(storage, new Date('2026-03-15T10:30:00'));
      return {
        old,
        oldGymUsesExerciseMap: summary.groups.Chest.sets,
        oldGymIgnoresWrongBackLabel: summary.groups.Back.sets,
        explicitBack: summary.groups.Back.sets,
        explicitBiceps: summary.groups.Biceps.sets,
      };
    });
    expect(result.old).toEqual({
      push: [['Chest', 'Triceps', 'Shoulders'], ['Shoulders', 'Triceps'], ['Triceps', 'Chest', 'Shoulders'], ['Core']],
      pull: [['Back', 'Biceps'], ['Core']],
      legs: [['Quads', 'Glutes'], ['Hamstrings'], ['Calves'], ['Core']],
      arms: [['Triceps', 'Chest', 'Shoulders'], ['Biceps'], ['Shoulders'], ['Core']],
      invalid: [[], [], [], [], []],
    });
    // The old session maps to Chest, not the wrong Back label. The schema-2
    // session adds Back and Biceps, so Back is 1 (not 2).
    expect(result.oldGymUsesExerciseMap).toBe(1);
    expect(result.explicitBack).toBe(1);
    expect(result.oldGymIgnoresWrongBackLabel).toBe(1);
    expect(result.explicitBiceps).toBe(1);
  });

  test('validates weight input and dates with clear errors', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/');
    const result = await page.evaluate(() => {
      const D = window.NexusAthleteDashboard;
      const now = new Date('2026-03-15T10:00:00');
      const check = (input, date) => D.validateWeight(input, date, now);
      return {
        empty: check('', '2026-03-15'),
        twoDecimals: check('82.45', '2026-03-15'),
        text: check('abc', '2026-03-15'),
        high: check('401', '2026-03-15'),
        badDate: check('82.4', '2026-02-30'),
        future: check('82.4', '2026-03-16'),
        lowEdge: check('20', '2026-03-15'),
        highEdge: check('400', '2026-03-15'),
        oneDecimal: check('82.4', '2026-03-15'),
      };
    });
    expect(result.empty).toEqual({ ok: false, error: 'Enter a weight in kilograms.' });
    expect(result.twoDecimals).toEqual({ ok: false, error: 'Use at most one decimal place.' });
    expect(result.text).toEqual({ ok: false, error: 'Enter a number between 20 and 400 kg.' });
    expect(result.high).toEqual({ ok: false, error: 'Enter a weight between 20 and 400 kg.' });
    expect(result.badDate).toEqual({ ok: false, error: 'Choose a valid date.' });
    expect(result.future).toEqual({ ok: false, error: 'Date cannot be in the future.' });
    expect(result.lowEdge).toEqual({ ok: true, weightKg: 20, date: '2026-03-15' });
    expect(result.highEdge).toEqual({ ok: true, weightKg: 400, date: '2026-03-15' });
    expect(result.oneDecimal).toEqual({ ok: true, weightKg: 82.4, date: '2026-03-15' });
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

test.describe('Phase 1 athlete dashboard — muscle map selection and intensity', () => {
  test.use({
    det: {
      storage: {
        'nexus_workout_2026-03-15': {
          data: {
            source: 'live', sessionId: 'back-volume', finished: true,
            log: Array.from({ length: 16 }, (_, i) => ({ exId: 'row', set: i + 1, reps: 8, ts: i + 1, muscles: ['Lats'] })),
          },
        },
      },
    },
  });

  test('shows heat level 2 for 16 sets and updates selection from legend and map', async ({ deterministic }) => {
    const { page, problems } = deterministic;
    await openPage({ page }, '/');
    await expect(page.locator('#muscleLegend .ad-muscle-row', { hasText: 'Back' })).toContainText('16 sets');
    await expect(page.locator('#muscleLegend .ad-muscle-row[data-muscle="Back"]')).toHaveAttribute('data-level', '2');
    await expect(page.locator('.ad-map-svg .muscle-region[data-muscle="Back"]').first()).toHaveClass(/level-2/);
    await expect(page.locator('.ad-map-svg .muscle-region[data-muscle="Back"]').first()).toHaveAttribute('data-level', '2');
    await expect(page.locator('.ad-map-svg .muscle-region[data-muscle="Chest"]').first()).toHaveAttribute('data-level', '0');
    await page.locator('#muscleLegend .ad-muscle-btn[data-muscle="Back"]').click();
    await expect(page.locator('#muscleDetail')).toHaveText('Back · 16 working sets · Last trained Mar 15');
    await expect(page.locator('#muscleLegend .ad-muscle-btn[data-muscle="Back"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#muscleLegend .ad-muscle-btn[data-muscle="Chest"]')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('.ad-map-svg .muscle-region[data-muscle="Chest"]').first().click();
    await expect(page.locator('#muscleDetail')).toHaveText('Chest · 0 working sets · Not trained in 28 days');
    await expect(page.locator('#muscleLegend .ad-muscle-btn[data-muscle="Chest"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#muscleLegend .ad-muscle-btn[data-muscle="Back"]')).toHaveAttribute('aria-pressed', 'false');
    expect(problems()).toEqual([]);
  });
});

test.describe('Phase 1 athlete dashboard — fresh device health hydration', () => {
  test.use({ det: { storage: {} } });

  test('loads the health import cache from the cloud and shows HRV and resting HR', async ({ deterministic }) => {
    const { page, gateway, problems } = deterministic;
    gateway.seed('nexus_health_github_cache_v1', {
      ts: 1773500000000,
      data: { hrv: [{ date: TODAY, value: 68 }], rhr: [{ date: TODAY, value: 56 }] },
    });
    await openPage({ page }, '/');
    await expect(page.locator('#bodyHrv')).toHaveText('68');
    await expect(page.locator('#bodyRhr')).toHaveText('56');
    await expect(page.locator('#bodyHrvMeta')).toHaveText('Import cache · Mar 15');
    await expect(page.locator('#bodyRhrMeta')).toHaveText('Import cache · Mar 15');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_health_github_cache_v1')).data.hrv[0].value)).toBe(68);
    expect(problems()).toEqual([]);
  });

  test('fresh device dashboard hydration stays under the 80 RPC budget', async ({ deterministic }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'performance budget is measured on chromium-desktop');
    const { page, gateway } = deterministic;
    gateway.seed('nexus_health_github_cache_v1', {
      ts: 1773500000000,
      data: { hrv: [{ date: TODAY, value: 68 }], rhr: [{ date: TODAY, value: 56 }] },
    });
    await openPage({ page }, '/');
    await expect(page.locator('#bodyHrv')).toHaveText('68');
    await page.waitForTimeout(500);
    expect(gateway.reads.length).toBeGreaterThan(0);
    expect(gateway.reads.length).toBeLessThan(80);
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

  test('blocks bad weight input, closes on cancel and Escape, and shows the trend bar', async ({ deterministic }) => {
    const { page, gateway, problems } = deterministic;
    await openPage({ page }, '/');
    await waitForAnimations(page);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const weightWritesBefore = gateway.writes.filter((w) => w.key === 'gym_measurements_v1').length;
    await expect(page.locator('#weightTrend .ad-trend-bar')).toHaveCount(1);
    await expect(page.locator('#weightTrend')).toHaveAttribute('aria-label', /80\.1 kg on Mar 10/);
    // DOM clicks skip WebKit's slow smooth-scroll actionability wait on this page.
    await page.locator('#weightSheetOpen').evaluate((el) => el.click());
    await expect(page.locator('#weightSheetBg')).toBeVisible();
    await expect(page.locator('#weightDateInput')).toHaveValue(TODAY);
    await expect(page.locator('#weightSheetOpen')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#weightSaveBtn').evaluate((el) => el.click());
    await expect(page.locator('#weightError')).toBeVisible();
    await expect(page.locator('#weightError')).toHaveText('Enter a weight in kilograms.');
    await page.locator('#weightInput').fill('500');
    await page.locator('#weightSaveBtn').evaluate((el) => el.click());
    await expect(page.locator('#weightError')).toHaveText('Enter a weight between 20 and 400 kg.');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_measurements_v1')))).toHaveLength(1);
    await page.waitForTimeout(150);
    expect(gateway.writes.filter((w) => w.key === 'gym_measurements_v1')).toHaveLength(weightWritesBefore);
    await page.locator('#weightSheetCancel').evaluate((el) => el.click());
    await expect(page.locator('#weightSheetBg')).toBeHidden();
    await expect(page.locator('#weightSheetOpen')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#weightSheetOpen').evaluate((el) => el.click());
    await expect(page.locator('#weightInput')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#weightSheetBg')).toBeHidden();
    await expect(page.locator('#weightSheetOpen')).toBeFocused();
    await page.locator('#weightSheetOpen').evaluate((el) => el.click());
    await page.locator('#weightSheetDismiss').evaluate((el) => el.click());
    await expect(page.locator('#weightSheetBg')).toBeHidden();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_measurements_v1')))).toHaveLength(1);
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
