const { test } = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../../api/state.js');

test('Brain gateway validates browser payloads and calls only fixed server RPCs', async () => {
  const previous = { ...process.env }, originalFetch = global.fetch;
  process.env.NEXUS_SECRET = 'server-test-secret';
  process.env.SUPABASE_URL = 'https://supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.test-signature';
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify('nexus-single-user-gateway'));
  };
  async function invoke(body) {
    const result = {};
    const res = { setHeader() {}, status(code) { result.status = code; return res; }, json(payload) { result.body = payload; return result; } };
    await handler({ method: 'POST', headers: { 'x-nexus-key': 'server-test-secret' }, body }, res);
    return result;
  }
  const event = { id: '00000000-0000-4000-8000-000000000001', region: 'focus', note: 'ok', weight: 2, source: 'manual', created_at: '2026-11-25T12:00:00Z' };
  try {
    assert.equal((await invoke({ action: 'brain_identity' })).status, 200);
    assert.deepEqual(JSON.parse(calls[0].init.body), {});
    assert.equal((await invoke({ action: 'brain_push_events', events: [event] })).status, 200);
    assert.equal(calls[1].url, 'https://supabase.test/rest/v1/rpc/nexus_brain_push_events');
    assert.deepEqual(JSON.parse(calls[1].init.body), { p_events: [event] });
    assert.equal((await invoke({ action: 'brain_pull_events', since: 3, limit: 20 })).status, 200);
    assert.deepEqual(JSON.parse(calls[2].init.body), { p_since: 3, p_limit: 20 });
    assert.equal((await invoke({ action: 'brain_push_events', events: [{ ...event, region: 'unknown' }] })).status, 400);
    assert.equal((await invoke({ action: 'brain_pull_events', since: -1, limit: 20 })).status, 400);
  } finally {
    global.fetch = originalFetch;
    for (const key of ['NEXUS_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
});
