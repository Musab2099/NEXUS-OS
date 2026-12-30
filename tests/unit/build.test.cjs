const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
test('build generates reproducible content-hash inventory and rejects missing assets', () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-build-'));
  try {
    for (const file of ['scripts', 'src', 'public', 'sw.js']) fs.cpSync(path.join(root, file), path.join(sandbox, file), { recursive: true });
    const build = () => spawnSync(process.execPath, ['scripts/build.js'], { cwd: sandbox, encoding: 'utf8', env: { ...process.env, SUPABASE_URL: 'https://supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'sentinel-server-secret', NEXUS_SECRET: 'sentinel-nexus-secret' } });
    const worker = () => fs.readFileSync(path.join(sandbox, 'dist/sw.js'), 'utf8');
    let result = build();
    assert.equal(result.status, 0, result.stderr);
    const first = worker();
    assert.match(first, /const CACHE_VERSION = 'nexus-[a-f0-9]{20}'/);
    assert.ok(!first.includes('__NEXUS_'));
    for (const file of ['scripts/sync.js', 'src/scripts/sync.js']) {
      const output = fs.readFileSync(path.join(sandbox, 'dist', file), 'utf8');
      assert.ok(!output.includes('sentinel-server-secret'));
      assert.ok(!output.includes('sentinel-nexus-secret'));
      assert.ok(!output.includes('SUPABASE_SERVICE_ROLE_KEY'));
    }
    const inventory = JSON.parse(first.match(/const CACHE_FILES = (\[[\s\S]*?\]);/)[1]);
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
    const screenshotNames = new Set(['screenshot-dashboard-wide.png', 'screenshot-gym-wide.png']);
    const excludedPaths = new Set(['/grind/index.html', '/grind-log.html']);
    const expected = walk(path.join(sandbox, 'dist')).map(file => '/' + path.relative(path.join(sandbox, 'dist'), file).replaceAll('\\', '/')).filter(file => file !== '/sw.js' && !screenshotNames.has(path.basename(file)) && !excludedPaths.has(file)).sort();
    assert.deepEqual(inventory.slice().sort(), expected);
    result = build(); assert.equal(result.status, 0, result.stderr); assert.equal(worker(), first);
    fs.appendFileSync(path.join(sandbox, 'src/styles/style.css'), '\n/* hash fixture */\n');
    result = build(); assert.equal(result.status, 0, result.stderr); assert.notEqual(worker(), first);
    const page = path.join(sandbox, 'src/pages/index.html');
    fs.appendFileSync(page, '<img src="/missing-build-fixture.png">');
    result = build(); assert.notEqual(result.status, 0); assert.match(result.stderr, /Missing shipped reference.*missing-build-fixture/);
  } finally { fs.rmSync(sandbox, { recursive: true, force: true }); }
});
