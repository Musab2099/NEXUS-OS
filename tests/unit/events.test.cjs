const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function eventsRuntime(initial = {}) {
  const values = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const dispatched = [];
  const cryptoAll = ['1f0a2b3c-0000-4000-8000-000000000001', '1f0a2b3c-0000-4000-8000-000000000002'];
  let cryptoIndex = 0;
  const context = {
    console, Date, Map, Set, JSON, Math, Promise, Object, Array,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    window: {
      addEventListener() {},
      crypto: { randomUUID: () => cryptoAll[cryptoIndex++ % cryptoAll.length] },
      dispatchEvent: event => dispatched.push(event)
    },
    localStorage: {
      getItem: k => values.get(k) != null ? values.get(k) : null,
      setItem: (k, v) => values.set(k, v),
      removeItem: k => values.delete(k),
      key: i => Array.from(values.keys())[i],
      get length() { return values.size; }
    }
  };
  vm.runInNewContext(fs.readFileSync('src/scripts/events.js', 'utf8'), context);
  return { events: context.window.NexusEvents, values, dispatched, window: context.window };
}

test('eventFromLog maps normal XP, workout bonus and habit bonus to the right modules', () => {
  const { events } = eventsRuntime();
  const ts = new Date('2026-10-01T15:04:05Z').getTime();
  const xp = events.eventFromLog({ name: 'Deep work', xp: 55, cat: 'focus', date: '2026-10-01', ts });
  assert.equal(xp.module, 'grind');
  assert.equal(xp.type, 'xp');
  assert.equal(xp.value.xp, 55);
  assert.equal(xp.meta.date, '2026-10-01');
  const workout = events.eventFromLog({ name: 'Completed workout (Push)', xp: 50, cat: 'fitness', date: '2026-10-01', ts });
  assert.equal(workout.module, 'gym');
  assert.equal(workout.type, 'workout_bonus');
  const habits = events.eventFromLog({ name: 'All daily habits → grind XP synergy', xp: 25, cat: 'focus', date: '2026-10-01', ts });
  assert.equal(habits.module, 'habits');
  assert.equal(habits.type, 'habit_bonus');
  assert.ok(xp.id !== workout.id);
});

test('event ids are deterministic per source so replays never duplicate', () => {
  const { events } = eventsRuntime();
  const log = { name: 'Built a feature', xp: 75, cat: 'code', date: '2026-10-02', ts: 123456 };
  const first = events.eventFromLog(log);
  const second = events.eventFromLog(Object.assign({}, log));
  assert.equal(first.id, second.id);
  const before = events.all().length;
  events.appendLocal([first, second]);
  assert.equal(events.all().length, before + 1);
});

test('eventFromSession and eventFromHabit validate shape and dates', () => {
  const { events } = eventsRuntime();
  assert.equal(events.eventFromSession('planche', { date: '2026-10-02', value: 12 }).module, 'skills');
  const skipped = events.eventFromSession('planche', { date: 'not-a-date', value: 10 });
  assert.equal(skipped, null);
  const hold = events.eventFromSession('planche', { date: '2026-10-02', value: 12, unit: 'sec', level: 2, note: 'clean' });
  assert.equal(hold.type, 'session');
  assert.equal(hold.value.value, 12);
  assert.equal(hold.value.skill, 'planche');
  const habit = events.eventFromHabit('h_water', '2026-10-02');
  assert.equal(habit.module, 'habits');
  assert.equal(habit.type, 'habit_done');
  assert.equal(habit.value.habitId, 'h_water');
  assert.equal(events.eventFromHabit('h_water', '10/02/2026'), null);
});

test('eventFromWorkout marks done/finished sessions only', () => {
  const { events } = eventsRuntime();
  const done = events.eventFromWorkout('nexus_workout_2026-10-02', { sessions: [{ sessionId: 'a', done: true, source: 'gym', dayIndex: 1 }, { sessionId: 'b', finished: true, log: [{ reps: 8 }], source: 'live', startTs: 1727856000000 }, { sessionId: 'c', done: false }] });
  assert.equal(done.length, 2);
  assert.equal(JSON.stringify(done.map(e => e.value.dayIndex).sort((a, b) => (a == null ? 1 : 0) - (b == null ? 1 : 0))), '[1,null]');
  assert.equal(done[0].meta.date, '2026-10-02');
  assert.deepEqual(Array.from(events.eventFromWorkout('nexus_workout_2026-10-02', { sessions: [] })), []);
  assert.equal(events.eventFromWorkout('nexus_workout_bad-date', { done: true }), null);
});

test('appendLocal persists locally and dedupes by id', () => {
  const { events, values } = eventsRuntime();
  const event = events.normalize({ module: 'grind', type: 'xp', value: { xp: 30, cat: 'code' }, meta: { date: '2026-10-03' } });
  events.appendLocal(event);
  events.appendLocal(Object.assign({}, event));
  const stored = JSON.parse(values.get('nexus_events_v1'));
  assert.equal(stored.events.length, 1);
  assert.equal(stored.events[0].value.xp, 30);
});

test('remote acknowledgements survive new appends and pulls', async () => {
  const { events, window, values } = eventsRuntime();
  const batches = [];
  window.NexusSync = {
    isOnline: () => true, getPassphrase: () => 'test-passphrase',
    _rpc: async (fn, args) => {
      if (fn === 'append_events') { batches.push(args.events); return args.events.length; }
      return [];
    }
  };
  const first = events.eventFromLog({ name: 'First', xp: 30, date: '2026-10-03', ts: 1000 });
  const second = events.eventFromLog({ name: 'Second', xp: 40, date: '2026-10-03', ts: 2000 });
  events.appendLocal(first);
  assert.equal(await events.pushRemote(), true);
  events.appendLocal(second);
  await events.pullRemote();
  assert.equal(await events.pushRemote(), true);
  assert.equal(await events.pushRemote(), true);
  assert.deepEqual(batches.map(batch => Array.from(batch, e => e.id)), [[first.id], [second.id]]);
  assert.deepEqual(JSON.parse(values.get('nexus_events_v1')).acked, [first.id, second.id]);
});

test('separate equal-valued skill sessions retain their identities and level zero', () => {
  const { events } = eventsRuntime();
  const session = { date: '2026-10-03', value: 12, level: 0, ts: 1000 };
  const first = events.eventFromSession('planche', session);
  const second = events.eventFromSession('planche', { ...session, ts: 2000 });
  assert.notEqual(first.id, second.id);
  assert.equal(first.value.level, 0);
  assert.equal(first.ts, 1000);
});

test('normalize rejects malformed events and fills ids/timestamps', () => {
  const { events } = eventsRuntime();
  assert.equal(events.normalize(null), null);
  assert.equal(events.normalize({ module: 'nope', type: 'xp' }), null);
  assert.equal(events.normalize({ module: 'grind', type: 'unknown' }), null);
  const filled = events.normalize({ module: 'gym', type: 'workout_done' });
  assert.ok(typeof filled.id === 'string' && filled.id.length > 0);
  assert.ok(Number.isFinite(filled.ts));
  const stringified = events.normalize({ module: 'grind', type: 'xp', value: 'raw', meta: 7 });
  assert.equal(JSON.stringify(stringified.value), JSON.stringify({ raw: 'raw' }));
  assert.equal(JSON.stringify(stringified.meta), JSON.stringify({ raw: 7 }));
});
