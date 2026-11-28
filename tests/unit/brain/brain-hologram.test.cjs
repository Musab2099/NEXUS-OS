const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const moduleUrl = path.resolve(__dirname, '../../../modules/brain/brain-hologram.js');
const source = `import(${JSON.stringify(require('node:url').pathToFileURL(moduleUrl).href)}).then(m => console.log(JSON.stringify({ ease:m.easeLevel(0,1,300), settled:m.easeLevel(.999,1,300), hit:m.regionAtPoint(-.25,-.22,0,0,1,1), miss:m.regionAtPoint(2,2,0,0,1,1) })))`;
test('hologram easing and hit-test helpers stay bounded and map brain regions', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout.trim());
  assert.ok(data.ease > 0.8 && data.ease < 1);
  assert.ok(data.settled > .999 && data.settled <= 1);
  assert.equal(data.hit, 'focus');
  assert.equal(data.miss, null);
});
