const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('brain math, daily prompt, and store suites pass across all timezones', () => {
  const runner = path.join(__dirname, 'brain', 'run-all.js');
  const res = spawnSync(process.execPath, [runner], { encoding: 'utf8' });
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
});
