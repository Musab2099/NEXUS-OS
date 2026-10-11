const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function load() {
  const context = { console, Date, Map, Set, Math, JSON, Promise, Object, Array, window: {} };
  vm.runInNewContext(fs.readFileSync('src/scripts/nexus-stats.js', 'utf8'), context);
  return context.window.NexusStats;
}

function grindEvent(date, xp, name) {
  return { id: 'grind' + date + xp, ts: new Date(date + 'T12:00:00Z').getTime(), module: 'grind', type: 'xp', value: { xp, cat: 'focus', name: name || 'work' }, meta: { date } };
}

function workoutDone(date, source) {
  return { id: 'gwd' + date + (source || ''), ts: new Date(date + 'T12:00:00Z').getTime(), module: 'gym', type: 'workout_done', value: { source: source || 'gym' }, meta: { date } };
}

function sessionEvent(skill, date, value) {
  return { id: 'skl' + skill + date + value, ts: new Date(date + 'T12:00:00Z').getTime(), module: 'skills', type: 'session', value: { skill, value }, meta: { date } };
}

function habitDone(habitId, date) {
  return { id: 'hbt' + habitId + date, ts: new Date(date + 'T12:00:00Z').getTime(), module: 'habits', type: 'habit_done', value: { habitId }, meta: { date } };
}

const NOW = new Date('2026-10-06T12:00:00');

test('rank ladder is 15 ranks at 500 XP with exact boundaries', () => {
  const stats = load();
  assert.equal(stats.RANKS.length, 15);
  assert.equal(stats.RANKS[0].name, 'Opal III');
  assert.equal(stats.RANKS[0].min, 0);
  assert.equal(stats.RANKS[3].name, 'Quartz III');
  assert.equal(stats.RANKS[3].min, 1500);
  assert.equal(stats.RANKS[14].name, 'Diamond I');
  assert.equal(stats.RANKS[14].min, 7000);
  assert.equal(stats.rankFor(0).rank.name, 'Opal III');
  assert.equal(stats.rankFor(499).rank.name, 'Opal III');
  assert.equal(stats.rankFor(500).rank.name, 'Opal II');
  assert.equal(stats.rankFor(7000).rank.name, 'Diamond I');
  assert.equal(stats.rankFor(999999).nextRank, null);
});

test('totalXP counts grind XP plus fixed bonuses, deduped by id', () => {
  const stats = load();
  const date = '2026-10-06';
  assert.equal(stats.totalXP([]), 0);
  assert.equal(stats.totalXP([grindEvent(date, 100)]), 100);
  assert.equal(stats.totalXP([grindEvent(date, 100), grindEvent(date, 100)]), 100);
  assert.equal(stats.totalXP([grindEvent(date, 100), Object.assign({}, workoutDone(date), { type: 'workout_bonus' })]), 150);
  // workout_done is an attendance record; it does not double-award XP on top of the grind log entry
  const curve = stats.totalCurve([grindEvent(date, 700)]);
  assert.equal(curve.level, 2);
  assert.equal(curve.xpIntoLevel, 200);
  assert.equal(curve.rank.name, 'Opal II');
});

test('muscle ranks: first set is Opal III and every 10 further sets advances a step', () => {
  const stats = load();
  const sets = day => Array.from({ length: day }, (_, i) => ({ reps: 8, muscles: ['Chest'] }));
  function gymSession(date, count) {
    return { id: 'ses' + date, ts: new Date(date + 'T12:00:00Z').getTime(), module: 'gym', type: 'session', value: { sets: sets(count) }, meta: { date } };
  }
  const empty = stats.muscleRanks([]);
  assert.equal(empty.groups.every(g => g.rank === null), true);
  assert.equal(empty.groups.find(g => g.name === 'Chest').sets, 0);
  const one = stats.muscleRanks([gymSession('2026-10-06', 1)]);
  assert.equal(one.groups.find(g => g.name === 'Chest').rank.name, 'Opal III');
  const eleven = stats.muscleRanks([gymSession('2026-10-06', 11)]);
  assert.equal(eleven.groups.find(g => g.name === 'Chest').rank.name, 'Opal II');
  const warmupOnly = stats.muscleRanks([{ module: 'gym', type: 'session', value: { sets: [{ reps: 8, muscles: ['Chest'], isWarmup: true }] }, meta: { date: '2026-10-06' } }]);
  assert.equal(warmupOnly.groups.find(g => g.name === 'Chest').sets, 0);
  const unclassified = stats.muscleRanks([{ module: 'gym', type: 'session', value: { sets: [{ reps: 8 }] }, meta: { date: '2026-10-06' } }]);
  assert.equal(unclassified.unclassified, 1);
});

test('streak counts consecutive days back from today', () => {
  const stats = load();
  const now = new Date('2026-10-06T12:00:00');
  const today = stats.dateKeyOf(now);
  const yesterday = stats.dateKeyOf(new Date(now.getTime() - 86400000));
  const twoDaysAgo = stats.dateKeyOf(new Date(now.getTime() - 2 * 86400000));
  const events = [habitDone('h_water', today), habitDone('h_water', yesterday), habitDone('h_read', yesterday)];
  assert.equal(stats.streak(events, 'habits', 'habit_done', now), 2);
  assert.equal(stats.streak(events.concat([habitDone('h_sun', twoDaysAgo)]), 'habits', 'habit_done', now), 3);
  assert.equal(stats.streak([], 'habits', 'habit_done', now), 0);
  assert.equal(stats.streak([workoutDone(today), workoutDone(yesterday)], 'gym', 'workout_done', now), 2);
});

test('attributes use the 7-day window and OVR is the average score', () => {
  const stats = load();
  const now = new Date('2026-10-06T12:00:00');
  const week = stats.days(7, now);
  const events = [];
  week.slice(0, 4).forEach(d => events.push(workoutDone(d)));
  week.slice(0, 3).forEach(d => events.push(sessionEvent('planche', d, 10)));
  week.slice(0, 5).forEach(d => events.push(grindEvent(d, 20)));
  ['h_water'].forEach(h => week.forEach(d => events.push(habitDone(h, d))));
  events.push({ module: 'habits', type: 'habit_defined', value: { habitId: 'h_water' }, ts: 0 });
  const attrs = stats.attributes(events, now);
  const training = attrs.find(a => a.name === 'Training');
  const focus = attrs.find(a => a.name === 'Focus');
  const discipline = attrs.find(a => a.name === 'Discipline');
  const skill = attrs.find(a => a.name === 'Skill practice');
  assert.equal(training.count, 4);
  assert.equal(training.score, 100);
  assert.equal(focus.count, 5);
  assert.equal(focus.score, 100);
  assert.equal(discipline.count, 7);
  assert.equal(discipline.score, 100);
  assert.equal(skill.count, 3);
  assert.equal(skill.score, 100);
  assert.equal(stats.overall(events, now), 100);
});

test('empty state produces zero XP, bottom rank, zero OVR', () => {
  const stats = load();
  const state = stats.all([]);
  assert.equal(state.totalXP, 0);
  assert.equal(state.rank.name, 'Opal III');
  assert.equal(state.ovr, 0);
  assert.equal(state.muscles.groups.every(g => g.rank === null), true);
});

test('validDate rejects malformed dates and future dates', () => {
  const stats = load();
  const now = new Date('2026-10-06T12:00:00');
  assert.equal(stats.validDate('2026-10-06', now), true);
  assert.equal(stats.validDate('2026-02-30', now), false);
  assert.equal(stats.validDate('2026-10-07', now), false);
  assert.equal(stats.validDate('bad', now), false);
});
