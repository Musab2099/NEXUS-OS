import assert from 'node:assert/strict';
import { createSuite } from './harness.js';
import { createBrainStore } from '../../../src/scripts/brain-store.js';
import { REGION_KEYS } from '../../../src/scripts/brain-config.js';

const { test, run } = createSuite(`brain-store (TZ=${process.env.TZ || 'system'})`);

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

function makeStore(nowMs = Date.UTC(2026, 10, 25, 12, 0, 0), extra = {}) {
  let seq = 0;
  const clock = { t: nowMs };
  const storage = extra.storage || makeStorage();
  const store = createBrainStore({
    storage,
    now: () => clock.t,
    makeId: () => `id-${++seq}`,
    watchExternal: false,
    autoRefresh: false,
    ...extra
  });
  return { store, clock, storage };
}

test('fresh store initializes empty regions, counts, and settings', () => {
  const { store } = makeStore();
  const s = store.getState();
  for (const key of REGION_KEYS) assert.equal(s.regions[key], 0);
  assert.equal(s.selected, null);
  assert.deepEqual(store.getCounts(), { focus: 0, body: 0, people: 0, create: 0, habits: 0 });
  assert.deepEqual(store.getSettings(), { halfLifeDays: 7, softCapK: 3 });
});

test('logEvent normalizes, persists, updates region level, and pulses', async () => {
  const { store } = makeStore();
  const pulses = [];
  store.on('pulse', (p) => pulses.push(p));

  const ev = await store.logEvent({ region: 'focus', weight: 3.4, note: '  deep coding  ' });
  assert.equal(ev.weight, 3);
  assert.equal(ev.note, 'deep coding');
  assert.equal(ev.source, 'manual');
  assert.equal(store.getState().regions.focus, 0.5);
  assert.deepEqual(pulses, [{ region: 'focus', strength: 0.6 }]);
});

test('logEvent dedupes by id and rejects invalid region or weight', async () => {
  const { store } = makeStore();
  const first = await store.logEvent({ id: 'fixed-1', region: 'create', weight: 2, note: 'first' });
  const dup = await store.logEvent({ id: 'fixed-1', region: 'create', weight: 5, note: 'second' });
  assert.equal(dup.note, first.note);
  assert.equal(store.getEvents().length, 1);

  await assert.rejects(store.logEvent({ region: 'nope' }), RangeError);
  await assert.rejects(store.logEvent({ region: 'body', weight: 0 }), RangeError);
});

test('ingestEvent returns null instead of throwing on bad input', async () => {
  const { store } = makeStore();
  assert.equal(await store.ingestEvent('invalid', 2, 'bad'), null);
  const ok = await store.ingestEvent('body', 4, 'Gym session', 'module');
  assert.equal(ok.source, 'module');
  assert.equal(store.getCounts().body, 1);
});

test('select, getEvents filtering/limit, and deleteEvent work as expected', async () => {
  const { store, clock } = makeStore();
  await store.logEvent({ region: 'focus', weight: 2, note: 'one' });
  clock.t += 1000;
  await store.logEvent({ region: 'body', weight: 3, note: 'two' });
  clock.t += 1000;
  await store.logEvent({ region: 'focus', weight: 4, note: 'three' });

  store.select('focus');
  assert.equal(store.getState().selected, 'focus');
  assert.deepEqual(store.getEvents({ region: 'focus' }).map((e) => e.note), ['three', 'one']);
  assert.equal(store.getEvents({ limit: 2 }).length, 2);

  assert.equal(store.deleteEvent('missing'), false);
  const removedId = store.getEvents({ region: 'focus' })[0].id;
  assert.equal(store.deleteEvent(removedId), true);
  assert.equal(store.getCounts().focus, 1);
});

test('setHalfLife validates range and updates decayed region levels', async () => {
  const { store, clock } = makeStore();
  await store.logEvent({ region: 'habits', weight: 3 });
  clock.t += 7 * 86400000;
  const atSeven = store.getState().regions.habits;
  store.setHalfLife(14);
  const atFourteen = store.getState().regions.habits;
  assert.ok(atFourteen > atSeven);
  assert.throws(() => store.setHalfLife(0), RangeError);
  assert.throws(() => store.setHalfLife(61), RangeError);
});

test('corrupt stored JSON is backed up and recovered cleanly', () => {
  const storage = makeStorage();
  storage.map.set('nexus.brain.v1', '{not valid json');
  const { store } = makeStore(Date.UTC(2026, 10, 25, 12), { storage });
  assert.ok(store.lastError);
  assert.equal(store.getEvents().length, 0);
  const keys = [...storage.map.keys()];
  assert.ok(keys.some((k) => k.startsWith('nexus.brain.v1.corrupt.')));
});

run();
