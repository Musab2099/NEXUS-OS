import assert from 'node:assert/strict';
import { createSuite } from './harness.js';
import { easeLevel, regionAtPoint } from '../../../modules/brain/brain-hologram.js';

const { test, run } = createSuite('brain-hologram');

test('easing approaches its target smoothly and stays in range', () => {
  const halfway = easeLevel(0, 1, 150);
  assert.ok(halfway > 0 && halfway < 1);
  assert.ok(easeLevel(halfway, 1, 300) > halfway);
  assert.equal(easeLevel(.5, 1, 0), .5);
  assert.equal(easeLevel(1.2, 0, -20), 1.2);
});

test('hit testing maps a region point and ignores outside points', () => {
  assert.equal(regionAtPoint(-.25, -.22, 0, 0, 1, 1), 'focus');
  assert.equal(regionAtPoint(2, 2, 0, 0, 1, 1), null);
});

run();
