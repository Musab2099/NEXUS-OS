import assert from 'node:assert/strict';
import { createSuite } from './harness.js';
import { REGION_KEYS } from '../../../src/scripts/brain-config.js';
import { decayFactor, softCap, computeRawTotals, computeRegionLevels } from '../../../src/scripts/brain-math.js';

const { test, run } = createSuite('brain-math');
const DAY_MS = 86400000;

test('empty events return zero for every region', () => {
  const levels = computeRegionLevels([], Date.now());
  for (const key of REGION_KEYS) assert.equal(levels[key], 0);
});

test('decayFactor is 1 at age 0, 0.5 at half-life, and 0.25 at two half-lives', () => {
  assert.equal(decayFactor(0, 7), 1);
  assert.equal(decayFactor(-3, 7), 1);
  assert.equal(decayFactor(7, 7), 0.5);
  assert.equal(decayFactor(14, 7), 0.25);
});

test('softCap is 0 at 0, 0.5 at raw === k, and strictly bounded below 1', () => {
  assert.equal(softCap(0, 3), 0);
  assert.equal(softCap(-5, 3), 0);
  assert.equal(softCap(3, 3), 0.5);
  const high = softCap(100000, 3);
  assert.ok(high > 0.99 && high < 1);
});

test('computeRegionLevels applies half-life decay and soft cap per region', () => {
  const now = Date.UTC(2026, 10, 25, 12, 0, 0);
  const events = [
    { region: 'focus', weight: 3, created_at: new Date(now).toISOString() },
    { region: 'body', weight: 4, created_at: new Date(now - 7 * DAY_MS).toISOString() },
    { region: 'people', weight: 4, created_at: new Date(now - 14 * DAY_MS).toISOString() }
  ];
  const levels = computeRegionLevels(events, now, { halfLifeDays: 7, softCapK: 3 });
  assert.equal(levels.focus, 0.5);
  assert.equal(levels.body, 2 / (2 + 3));
  assert.equal(levels.people, 1 / (1 + 3));
  assert.equal(levels.create, 0);
  assert.equal(levels.habits, 0);
});

test('invalid events and unknown regions are safely ignored', () => {
  const now = Date.UTC(2026, 10, 25, 12, 0, 0);
  const totals = computeRawTotals([
    null,
    { region: 'unknown', weight: 5, created_at: new Date(now).toISOString() },
    { region: 'focus', weight: -2, created_at: new Date(now).toISOString() },
    { region: 'focus', weight: 2, created_at: 'not-a-date' },
    { region: 'create', weight: 2, created_at: new Date(now).toISOString() }
  ], now);
  assert.equal(totals.focus, 0);
  assert.equal(totals.create, 2);
});

run();
