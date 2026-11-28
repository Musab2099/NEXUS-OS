import assert from 'node:assert/strict';
import { createSuite } from './harness.js';
import { createBrainStore } from '../../../src/scripts/brain-store.js';
import { REGION_KEYS } from '../../../src/scripts/brain-config.js';
import { addDays, getPromptForDate, localDateKey, msUntilNextLocalMidnight } from '../../../src/scripts/brain-daily.js';

const { test, run } = createSuite(`brain-daily-store (TZ=${process.env.TZ || 'system'})`);

const local = (key, h = 12, mi = 0, s = 0, ms = 0) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, h, mi, s, ms).getTime();
};

function makeStorage({ failWrites = false } = {}) {
  const map = new Map();
  return {
    map,
    failWrites,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (this.failWrites) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); }
  };
}

function makeStore(startKey = '2026-11-25', extra = {}) {
  const clock = { t: local(startKey, 12) };
  const storage = extra.storage || makeStorage();
  const store = createBrainStore({ storage, now: () => clock.t, watchExternal: false, autoRefresh: false, ...extra });
  const pulses = [];
  store.on('pulse', (p) => pulses.push(p));
  const at = (key, h = 12, mi = 0, s = 0, ms = 0) => { clock.t = local(key, h, mi, s, ms); };
  return { store, clock, storage, pulses, at };
}

test('fresh store exposes today\'s prompt, uncompleted, and an empty streak', () => {
  const { store } = makeStore();
  const s = store.getState();
  assert.deepEqual(s.todayPrompt, { ...getPromptForDate('2026-11-25'), completed: false });
  assert.equal(s.streak, 0);
  assert.deepEqual(store.getStreakInfo(), { streak: 0, goal: 7, progress: 0, lastCompleted: null, completedToday: false, atRisk: false });
});

test('completePrompt logs an event in the prompt\'s region and starts the streak', async () => {
  const { store, pulses } = makeStore();
  const prompt = store.getDailyPrompt();
  const r = await store.completePrompt();
  assert.equal(r.alreadyCompleted, false);
  assert.equal(r.streak, 1);
  assert.equal(r.milestone, false);
  assert.equal(r.event.region, prompt.region);
  assert.equal(r.event.weight, 2);
  assert.equal(r.event.source, 'manual');
  assert.equal(r.event.note, `Daily: ${prompt.question}`);
  assert.equal(store.getEvents().length, 1);
  assert.ok(store.getState().regions[prompt.region] > 0);
  assert.equal(store.getState().streak, 1);
  assert.equal(store.getState().todayPrompt.completed, true);
  assert.deepEqual(pulses, [{ region: prompt.region, strength: 0.4 }]);
});

test('completePrompt accepts a custom note and weight', async () => {
  const { store } = makeStore();
  const r = await store.completePrompt({ note: '  25 min no phone, built the sync queue ', weight: 4 });
  assert.equal(r.event.note, '25 min no phone, built the sync queue');
  assert.equal(r.event.weight, 4);
  const blank = makeStore('2026-11-26');
  assert.match((await blank.store.completePrompt({ note: '   ' })).event.note, /^Daily: /);
});

test('completing twice on the same day does nothing the second time', async () => {
  const { store, pulses } = makeStore();
  await store.completePrompt();
  const again = await store.completePrompt();
  assert.deepEqual(again, { event: null, streak: 1, alreadyCompleted: true, milestone: false });
  assert.equal(store.getEvents().length, 1);
  assert.equal(pulses.length, 1);
});

test('concurrent completePrompt calls only count once', async () => {
  const { store } = makeStore();
  const results = await Promise.all([store.completePrompt(), store.completePrompt(), store.completePrompt()]);
  assert.equal(results.filter((r) => !r.alreadyCompleted).length, 1);
  assert.equal(store.getEvents().length, 1);
  assert.equal(store.getState().streak, 1);
});

test('seven consecutive days fire the full-brain pulse on day 7 only', async () => {
  const { store, pulses, at } = makeStore();
  let key = '2026-11-25';
  for (let day = 1; day <= 8; day += 1) {
    at(key, 20);
    const before = pulses.length;
    const r = await store.completePrompt();
    assert.equal(r.streak, day);
    const fresh = pulses.slice(before);
    const allPulses = fresh.filter((p) => p.region === 'all');
    if (day === 7) {
      assert.equal(r.milestone, true);
      assert.deepEqual(allPulses, [{ region: 'all', strength: 1 }]);
      assert.equal(fresh.length, 2);
      assert.notEqual(fresh[0].region, 'all');
    } else {
      assert.equal(r.milestone, false);
      assert.equal(allPulses.length, 0);
      assert.equal(fresh.length, 1);
    }
    key = addDays(key, 1);
  }
  assert.equal(store.getStreakInfo().progress, 1);
});

test('the full-brain pulse repeats on day 14', async () => {
  const { store, pulses, at } = makeStore();
  let key = '2026-11-25';
  for (let day = 1; day <= 14; day += 1) {
    at(key, 9);
    await store.completePrompt();
    key = addDays(key, 1);
  }
  assert.equal(pulses.filter((p) => p.region === 'all').length, 2);
  assert.equal(store.getStreakInfo().progress, 7);
});

test('missing a day resets: streak stays alive through the next day, then reads 0 and restarts at 1', async () => {
  const { store, at } = makeStore();
  at('2026-11-25', 10);
  await store.completePrompt();
  at('2026-11-26', 10);
  await store.completePrompt();
  assert.equal(store.getState().streak, 2);

  at('2026-11-27', 8);
  assert.equal(store.getState().streak, 2);
  assert.equal(store.getStreakInfo().atRisk, true);
  assert.equal(store.getStreakInfo().completedToday, false);

  at('2026-11-28', 8);
  assert.equal(store.getState().streak, 0);
  assert.equal(store.getStreakInfo().atRisk, false);

  const r = await store.completePrompt();
  assert.equal(r.streak, 1);
  assert.equal(store.getState().streak, 1);
});

test('midnight edge: 23:59:59 and 00:00:00 are different days', async () => {
  const { store, at } = makeStore();
  at('2026-11-25', 23, 59, 59, 999);
  assert.equal((await store.completePrompt()).streak, 1);
  assert.equal(store.getState().todayPrompt.completed, true);

  at('2026-11-26', 0, 0, 0, 0);
  assert.equal(store.getState().todayPrompt.completed, false);
  assert.equal(store.getState().todayPrompt.date, '2026-11-26');
  assert.equal(store.getState().streak, 1);
  assert.equal((await store.completePrompt()).streak, 2);
});

test('midnight edge: 00:00:00 and 23:59:59 the same day count once', async () => {
  const { store, at } = makeStore();
  at('2026-11-25', 0, 0, 0, 0);
  assert.equal((await store.completePrompt()).alreadyCompleted, false);
  at('2026-11-25', 23, 59, 59, 999);
  assert.equal((await store.completePrompt()).alreadyCompleted, true);
  assert.equal(store.getState().streak, 1);
});

test('midnight edge: late-night then early-morning completions keep the streak across all of 2026', async () => {
  for (const [h, mi, s] of [[23, 59, 59], [0, 0, 1], [12, 0, 0]]) {
    const { store, at } = makeStore('2026-01-01');
    let key = '2026-01-01';
    let last;
    for (let i = 0; i < 365; i += 1) {
      at(key, h, mi, s);
      last = await store.completePrompt();
      assert.equal(last.streak, i + 1, `${key} at ${h}:${mi}:${s}`);
      key = addDays(key, 1);
    }
    assert.equal(last.streak, 365);
  }
});

test('one completion on a different calendar day than the last always advances, even across DST changes', async () => {
  for (const [from, to] of [['2026-03-06', '2026-03-10'], ['2026-10-30', '2026-11-03'], ['2026-09-25', '2026-09-29'], ['2026-04-03', '2026-04-07']]) {
    const { store, at } = makeStore(from);
    let key = from;
    let n = 0;
    while (key <= to) {
      at(key, 23, 30);
      n += 1;
      assert.equal((await store.completePrompt()).streak, n, key);
      at(addDays(key, 1), 0, 30);
      assert.equal(store.getState().todayPrompt.completed, false, `${key} -> next day early morning`);
      key = addDays(key, 1);
    }
  }
});

test('traveling west (device date goes back a day) does not allow a double count or break the streak', async () => {
  const { store, at } = makeStore();
  at('2026-11-25', 22);
  await store.completePrompt();
  at('2026-11-26', 9);
  await store.completePrompt();
  at('2026-11-25', 23);
  assert.equal(store.getState().todayPrompt.completed, true);
  assert.equal((await store.completePrompt()).alreadyCompleted, true);
  assert.equal(store.getState().streak, 2);
  at('2026-11-27', 9);
  assert.equal((await store.completePrompt()).streak, 3);
});

test('a clock set far in the past does not lock completions out', async () => {
  const { store, at } = makeStore();
  at('2026-11-25', 10);
  await store.completePrompt();
  at('2026-11-30', 10);
  await store.completePrompt();
  at('2026-11-20', 10);
  assert.equal(store.getState().streak, 0);
  assert.equal(store.getState().todayPrompt.completed, false);
  assert.equal((await store.completePrompt()).streak, 1);
});

test('invalid completion input changes nothing', async () => {
  const { store } = makeStore();
  await assert.rejects(store.completePrompt({ weight: 0 }), RangeError);
  await assert.rejects(store.completePrompt({ weight: 'abc' }), RangeError);
  assert.equal(store.getEvents().length, 0);
  assert.equal(store.getState().streak, 0);
  assert.equal(store.getStreakInfo().lastCompleted, null);
  assert.equal((await store.completePrompt()).streak, 1);
});

test('streak, last-completed date and update stamp persist across instances', async () => {
  const storage = makeStorage();
  const a = makeStore('2026-11-25', { storage });
  await a.store.completePrompt();
  a.at('2026-11-26', 18);
  await a.store.completePrompt();

  const b = makeStore('2026-11-26', { storage });
  b.at('2026-11-26', 19);
  assert.equal(b.store.getState().streak, 2);
  assert.equal(b.store.getStreakInfo().lastCompleted, '2026-11-26');
  assert.equal(b.store.getState().todayPrompt.completed, true);
  const saved = JSON.parse(storage.map.get('nexus.brain.v1'));
  assert.equal(saved.meta.streak, 2);
  assert.equal(saved.meta.lastCompleted, '2026-11-26');
  assert.ok(Number.isFinite(Date.parse(saved.meta.updatedAt)));
});

test('impossible stored dates and bad update stamps are dropped on load', () => {
  const storage = makeStorage();
  storage.map.set('nexus.brain.v1', JSON.stringify({ events: [], meta: { streak: 5, lastCompleted: '2026-02-30', updatedAt: 'nope' } }));
  const { store } = makeStore('2026-11-25', { storage });
  assert.equal(store.getStreakInfo().lastCompleted, null);
  assert.equal(store.getState().streak, 0);
});

test('a failing storage write still advances the streak in memory', async () => {
  const storage = makeStorage({ failWrites: true });
  const { store } = makeStore('2026-11-25', { storage });
  const r = await store.completePrompt();
  assert.equal(r.streak, 1);
  assert.ok(store.lastError);
  assert.equal(store.getState().streak, 1);
});

test('manual logEvent does not count as completing the daily prompt', async () => {
  const { store } = makeStore();
  await store.logEvent({ region: getPromptForDate('2026-11-25').region });
  assert.equal(store.getState().todayPrompt.completed, false);
  assert.equal(store.getState().streak, 0);
});

test('subscribers get one notification per completion', async () => {
  const { store } = makeStore();
  let calls = 0;
  store.subscribe(() => { calls += 1; });
  await store.completePrompt();
  await store.completePrompt();
  assert.equal(calls, 1);
});

test('midnight timer: scheduled for the next local midnight, notifies with the new day, reschedules, and destroy cancels', () => {
  const timers = [];
  const schedule = (fn, ms) => {
    const t = { fn, ms, cancelled: false };
    timers.push(t);
    return () => { t.cancelled = true; };
  };
  const clock = { t: local('2026-11-25', 23, 59, 30) };
  const store = createBrainStore({ storage: makeStorage(), now: () => clock.t, watchExternal: false, autoRefresh: true, schedule });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 31000);

  const seen = [];
  store.subscribe((s) => seen.push(s.todayPrompt.date));
  clock.t += 31000;
  timers[0].fn();
  assert.deepEqual(seen, ['2026-11-26']);
  assert.equal(timers.length, 2);
  assert.equal(timers[1].ms, msUntilNextLocalMidnight(clock.t) + 1000);

  store.destroy();
  assert.equal(timers[1].cancelled, true);
});

test('autoRefresh off schedules nothing', () => {
  let scheduled = 0;
  createBrainStore({ storage: makeStorage(), watchExternal: false, autoRefresh: false, schedule: () => { scheduled += 1; return () => {}; } });
  assert.equal(scheduled, 0);
});

test('todayPrompt region always matches the rotation for the local date', () => {
  const { store, at } = makeStore();
  for (const key of ['2026-11-25', '2026-11-26', '2026-12-31', '2027-01-01', '2028-02-29']) {
    at(key, 3);
    const p = store.getState().todayPrompt;
    assert.equal(p.date, localDateKey(local(key, 3)));
    assert.ok(REGION_KEYS.includes(p.region));
    assert.deepEqual({ date: p.date, region: p.region, question: p.question }, getPromptForDate(key));
  }
});

run();
