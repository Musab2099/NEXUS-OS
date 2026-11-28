import assert from 'node:assert/strict';
import { createSuite } from './harness.js';
import { REGION_KEYS } from '../../../src/scripts/brain-config.js';
import { PROMPT_POOLS } from '../../../src/scripts/brain-prompts.js';
import {
  localDateKey, isValidDateKey, dayNumber, dayDiff, addDays, msUntilNextLocalMidnight,
  getPromptForDate, evaluateStreak, applyCompletion, isMilestone
} from '../../../src/scripts/brain-daily.js';

const { test, run } = createSuite(`brain-daily (TZ=${process.env.TZ || 'system'})`);

const local = (key, h = 12, mi = 0, s = 0, ms = 0) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, h, mi, s, ms).getTime();
};

function yearKeys(year) {
  const keys = [];
  for (let k = `${year}-01-01`; k <= `${year}-12-31`; k = addDays(k, 1)) keys.push(k);
  return keys;
}

test('every region has at least 7 unique, specific questions', () => {
  const all = new Set();
  for (const key of REGION_KEYS) {
    const pool = PROMPT_POOLS[key];
    assert.ok(pool.length >= 7, `${key} pool has ${pool.length}`);
    assert.equal(new Set(pool).size, pool.length);
    for (const q of pool) {
      assert.ok(q.endsWith('?') && q.length > 30, q);
      assert.ok(!all.has(q), `duplicate across regions: ${q}`);
      all.add(q);
    }
  }
});

test('prompt for a date is deterministic and rotates regions in order', () => {
  assert.deepEqual(getPromptForDate('2026-11-25'), getPromptForDate('2026-11-25'));
  assert.equal(getPromptForDate('1970-01-01').region, 'focus');
  assert.equal(getPromptForDate('1970-01-01').question, PROMPT_POOLS.focus[0]);
  let key = '2026-11-25';
  let idx = REGION_KEYS.indexOf(getPromptForDate(key).region);
  for (let i = 0; i < 40; i += 1) {
    key = addDays(key, 1);
    idx = (idx + 1) % REGION_KEYS.length;
    assert.equal(getPromptForDate(key).region, REGION_KEYS[idx]);
  }
});

test('each region cycles through its whole pool before repeating a question', () => {
  for (const region of REGION_KEYS) {
    const pool = PROMPT_POOLS[region];
    const seen = [];
    let key = '2026-01-01';
    while (seen.length < pool.length) {
      const p = getPromptForDate(key);
      if (p.region === region) seen.push(p.question);
      key = addDays(key, 1);
    }
    assert.deepEqual([...seen].sort(), [...pool].sort());
  }
});

test('date key validation catches impossible dates', () => {
  for (const ok of ['2026-11-25', '2028-02-29', '2026-12-31']) assert.ok(isValidDateKey(ok), ok);
  for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-1-1', 'yesterday', '', null, undefined, 20261125]) {
    assert.equal(isValidDateKey(bad), false, String(bad));
  }
});

test('addDays and dayDiff cross month, year and leap boundaries', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(dayDiff('2026-11-25', '2026-11-26'), 1);
  assert.equal(dayDiff('2026-11-26', '2026-11-25'), -1);
  assert.equal(dayDiff('2026-01-01', '2027-01-01'), 365);
  assert.equal(dayNumber('1970-01-02'), 1);
});

test('localDateKey uses the device-local date, flipping exactly at local midnight', () => {
  assert.equal(localDateKey(local('2026-11-25', 23, 59, 59, 999)), '2026-11-25');
  assert.equal(localDateKey(local('2026-11-26', 0, 0, 0, 0)), '2026-11-26');
  assert.equal(localDateKey(local('2026-11-26', 0, 0, 0, 0) - 1), '2026-11-25');
});

test('every day of 2026 maps to its own local date at 00:00:00, noon and 23:59:59', () => {
  let prev = null;
  for (const key of yearKeys(2026)) {
    assert.equal(localDateKey(local(key, 0, 0, 0)), key);
    assert.equal(localDateKey(local(key, 12)), key);
    assert.equal(localDateKey(local(key, 23, 59, 59)), key);
    if (prev) assert.equal(dayDiff(prev, localDateKey(local(key, 12))), 1);
    prev = key;
  }
});

test('msUntilNextLocalMidnight lands exactly on the next local day, including DST days', () => {
  assert.equal(msUntilNextLocalMidnight(local('2026-11-25', 23, 59, 30)), 30000);
  for (const key of yearKeys(2026)) {
    const now = local(key, 12);
    const ms = msUntilNextLocalMidnight(now);
    assert.equal(localDateKey(now + ms), addDays(key, 1), `at boundary ${key}`);
    assert.equal(localDateKey(now + ms - 1), key, `just before boundary ${key}`);
  }
});

test('evaluateStreak: never completed, same day, yesterday, gap, and timezone shifts', () => {
  const t = '2026-11-25';
  assert.deepEqual(evaluateStreak({ streak: 0, lastCompleted: null }, t), { streak: 0, completedToday: false, atRisk: false });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: '2026-11-25' }, t), { streak: 4, completedToday: true, atRisk: false });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: '2026-11-24' }, t), { streak: 4, completedToday: false, atRisk: true });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: '2026-11-23' }, t), { streak: 0, completedToday: false, atRisk: false });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: '2026-11-26' }, t), { streak: 4, completedToday: true, atRisk: false });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: '2026-11-30' }, t), { streak: 0, completedToday: false, atRisk: false });
  assert.deepEqual(evaluateStreak({ streak: 4, lastCompleted: 'garbage' }, t), { streak: 0, completedToday: false, atRisk: false });
});

test('applyCompletion: starts at 1, continues, resets after a miss, is idempotent same day', () => {
  const t = '2026-11-25';
  assert.deepEqual(applyCompletion({ streak: 0, lastCompleted: null }, t), { alreadyCompleted: false, streak: 1, lastCompleted: t });
  assert.deepEqual(applyCompletion({ streak: 4, lastCompleted: '2026-11-24' }, t), { alreadyCompleted: false, streak: 5, lastCompleted: t });
  assert.deepEqual(applyCompletion({ streak: 4, lastCompleted: '2026-11-22' }, t), { alreadyCompleted: false, streak: 1, lastCompleted: t });
  assert.deepEqual(applyCompletion({ streak: 4, lastCompleted: t }, t), { alreadyCompleted: true, streak: 4, lastCompleted: t });
  assert.deepEqual(applyCompletion({ streak: 0, lastCompleted: '2026-11-24' }, t), { alreadyCompleted: false, streak: 1, lastCompleted: t });
});

test('isMilestone fires on multiples of the goal only', () => {
  assert.deepEqual([0, 1, 6, 7, 8, 13, 14, 21].map((n) => isMilestone(n, 7)), [false, false, false, true, false, false, true, true]);
});

run();
