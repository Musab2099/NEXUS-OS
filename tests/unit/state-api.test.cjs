const { test } = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../../api/state.js');
const { buildSupabaseHeaders } = handler;
const JWT_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.test-signature';

test('buildSupabaseHeaders sends both header forms for legacy JWTs and apikey only for sb_secret_ keys', () => {
  const extra = { 'Content-Type': 'application/json' };
  const legacy = buildSupabaseHeaders(JWT_KEY, extra);
  assert.equal(legacy.apikey, JWT_KEY);
  assert.equal(legacy.Authorization, 'Bearer ' + JWT_KEY);
  assert.equal(legacy['Content-Type'], 'application/json');
  const secret = buildSupabaseHeaders('sb_secret_example-not-a-real-key', extra);
  assert.equal(secret.apikey, 'sb_secret_example-not-a-real-key');
  assert.equal(Object.prototype.hasOwnProperty.call(secret, 'Authorization'), false);
  assert.throws(() => buildSupabaseHeaders('sb_publishable_example-not-a-real-key'), /publishable key/);
});

test('state gateway rejects unauthorized calls and forwards only allowed operations with server credentials', async () => {
  const previous = { ...process.env }, originalFetch = global.fetch;
  process.env.NEXUS_SECRET = 'server-test-secret';
  process.env.SUPABASE_URL = 'https://supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = JWT_KEY;
  const calls = [];
  global.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify([{ key: 'x', data: { count: 1 } }])); };
  const invoke = async (body, key = 'server-test-secret', method = 'POST') => {
    const result = { headers: {} };
    const res = { setHeader: (k, v) => { result.headers[k] = v; }, status: code => { result.status = code; return res; }, json: payload => { result.body = payload; return result; } };
    await handler({ method, headers: key == null ? {} : { 'x-nexus-key': key }, body }, res);
    return result;
  };
  try {
    for (const key of [null, '', 'wrong', ['server-test-secret']]) {
      const result = await invoke({ action: 'read', key: 'x' }, key);
      assert.equal(result.status, 401);
      assert.equal(result.headers['Cache-Control'], 'no-store');
    }
    assert.equal(calls.length, 0);
    assert.equal((await invoke({}, undefined, 'GET')).status, 405);
    for (const body of ['{', {}, { action: 'unknown' }, { action: 'read', key: '' }, { action: 'write', key: 'x' }, { action: 'write', key: 'x', data: 1, insertOnly: 'yes' }, { action: 'events_append', events: [{ id: 'x' }] }]) assert.equal((await invoke(body)).status, 400);
    assert.equal((await invoke(' '.repeat(1024 * 1024 + 1))).status, 413);
    const read = await invoke({ action: 'read', key: 'x' });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.data[0].data, { count: 1 });
    assert.equal(calls[0].url, 'https://supabase.test/rest/v1/rpc/get_state');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer ' + JWT_KEY);
    assert.equal(calls[0].init.headers.apikey, JWT_KEY);
    assert.deepEqual(JSON.parse(calls[0].init.body), { p_key: 'x' });
    await invoke({ action: 'write', key: 'x', data: { count: 2 }, insertOnly: true });
    assert.deepEqual(JSON.parse(calls[1].init.body), { p_key: 'x', p_data: { count: 2 }, p_insert_only: true });
    await invoke({ action: 'write', key: 'x', data: null });
    assert.equal(JSON.parse(calls[2].init.body).p_data, null);
    await invoke({ action: 'events_append', events: [{ id: 'one', ts: '2026-10-12T10:00:00Z', module: 'grind', type: 'xp', sourceKey: 'forged', value: { xp: 5 } }] });
    assert.equal(JSON.parse(calls[3].init.body).events[0].sourceKey, undefined);
    global.fetch = async () => new Response('sensitive database error', { status: 500 });
    assert.equal((await invoke({ action: 'read', key: 'x' })).status, 502);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_example-not-a-real-key';
    global.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify([])); };
    const secretOk = await invoke({ action: 'read', key: 'x' });
    assert.equal(secretOk.status, 200);
    assert.equal(calls[4].init.headers.apikey, 'sb_secret_example-not-a-real-key');
    assert.equal(Object.prototype.hasOwnProperty.call(calls[4].init.headers, 'Authorization'), false);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_publishable_example-not-a-real-key';
    const badKey = await invoke({ action: 'read', key: 'x' });
    assert.equal(badKey.status, 503);
    assert.match(badKey.body.error, /publishable key/);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.equal((await invoke({ action: 'read', key: 'x' })).status, 503);
  } finally {
    global.fetch = originalFetch;
    for (const key of ['NEXUS_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
});
