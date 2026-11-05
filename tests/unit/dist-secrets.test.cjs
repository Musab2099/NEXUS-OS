// Fails the build (and this suite) if a server credential reaches dist/.
// The client is only allowed to send the header NAME X-Nexus-Key with the
// user's own passphrase; key values, service-role names and JWTs must stay in
// /api/state and Vercel env.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const SENTINELS = {
  NEXUS_SECRET: 'sentinel-nexus-secret-3f9a',
  SUPABASE_URL: 'https://sentinel-project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'sentinel-service-role-3f9a',
  SUPABASE_KEY: 'sentinel-anon-key-3f9a',
};
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf']);
const PATTERNS = [
  [/NEXUS_SECRET/, 'env name NEXUS_SECRET'],
  [/SUPABASE_SERVICE_ROLE_KEY/, 'env name SUPABASE_SERVICE_ROLE_KEY'],
  [/service_role/i, 'service_role'],
  [/\bsb_secret_[A-Za-z0-9_-]{8,}/, 'Supabase secret key'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT'],
  [/\bapikey\s*[:=]\s*['"][^'"]{8,}['"]/i, 'hardcoded apikey'],
  [/Authorization\s*:\s*['"]Bearer\s+[^'"]{8,}/i, 'hardcoded bearer token'],
];

function makeSandbox() {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-secrets-'));
  for (const file of ['scripts', 'src', 'public', 'sw.js']) {
    fs.cpSync(path.join(root, file), path.join(sandbox, file), { recursive: true });
  }
  return sandbox;
}

function build(sandbox) {
  return spawnSync(process.execPath, ['scripts/build.js'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, ...SENTINELS },
  });
}

function shipped(sandbox) {
  const dist = path.join(sandbox, 'dist');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
  return walk(dist).filter(file => !BINARY.has(path.extname(file).toLowerCase()));
}

test('build ships no credentials and keeps only the X-Nexus-Key header name', () => {
  const sandbox = makeSandbox();
  try {
    const result = build(sandbox);
    assert.equal(result.status, 0, result.stderr);
    const files = shipped(sandbox);
    assert.ok(files.length > 40, `expected the full bundle, saw ${files.length} files`);
    const problems = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const relative = path.relative(path.join(sandbox, 'dist'), file).replaceAll('\\', '/');
      for (const [regex, label] of PATTERNS) if (regex.test(text)) problems.push(`${label} in ${relative}`);
      for (const [name, value] of Object.entries(SENTINELS)) {
        if (name === 'SUPABASE_URL') continue; // a URL is not a credential, but it must not be injected either
        if (text.includes(value)) problems.push(`${name} value in ${relative}`);
      }
    }
    assert.deepEqual(problems, []);

    const client = fs.readFileSync(path.join(sandbox, 'dist/src/scripts/sync.js'), 'utf8');
    assert.ok(client.includes('X-Nexus-Key'), 'the passphrase header name must reach the client');
    assert.ok(/read\(PASS_KEY/.test(client), 'the key comes from localStorage, not the bundle');
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test('build fails when a credential pattern is shipped', () => {
  const sandbox = makeSandbox();
  try {
    const page = path.join(sandbox, 'src/pages/offline.html');
    fs.appendFileSync(page, '\n<!-- debug: supabase service_role key -->\n');
    let result = build(sandbox);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Credential leak: service_role in shipped file .*offline\.html/);

    fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('service_role key', 'supabase test'));
    const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl';
    fs.appendFileSync(page, `\n<script>window.__k = '${token}';</script>\n`);
    result = build(sandbox);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Credential leak: (JWT|hardcoded)/);

    fs.writeFileSync(page, '<!doctype html><title>offline</title>');
    result = build(sandbox);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
