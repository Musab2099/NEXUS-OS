import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrainStore } from '../brain-store.js';
import { createBrainSync } from '../brain-sync.js';
import { createGatewayTransport } from '../brain-sync-gateway.js';
import { memoryStorage } from '../brain-storage.js';

function gateway() {
  const events = new Map();
  let seq = 0;
  let state = null;
  const calls = [];
  const fetch = async (_url, init) => {
    assert.equal(init.headers['X-Nexus-Key'], 'test-shared-key');
    const body = JSON.parse(init.body);
    calls.push(body.action);
    let data;
    if (body.action === 'brain_identity') data = 'nexus-single-user-gateway';
    else if (body.action === 'brain_push_events') {
      for (const event of body.events) if (!events.has(event.id)) events.set(event.id, { ...event, deleted_at: null, seq: ++seq });
      data = body.events.length;
    } else if (body.action === 'brain_push_deletes') {
      for (const id of body.ids) {
        const row = events.get(id);
        if (row && !row.deleted_at) events.set(id, { ...row, deleted_at: new Date().toISOString(), seq: ++seq });
      }
      data = body.ids.length;
    } else if (body.action === 'brain_pull_events') {
      data = [...events.values()].filter(row => row.seq > body.since).sort((a,b) => a.seq-b.seq).slice(0, body.limit);
    } else if (body.action === 'brain_pull_state') data = state ? [state] : [];
    else if (body.action === 'brain_push_state') { state = { ...body.state }; data = [state]; }
    else return new Response(JSON.stringify({ error: 'unknown action' }), { status: 400 });
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, events, calls };
}

function makeDevice(server) {
  const store = createBrainStore({ storage: memoryStorage(), autoRefresh: false });
  const sync = createBrainSync({
    store,
    transport: createGatewayTransport({ fetch: server.fetch, getKey: () => 'test-shared-key' }),
    storage: memoryStorage(),
    isOnline: () => true,
    schedule: () => () => {}
  });
  return { store, sync };
}

test('gateway transport sends authenticated /api/state requests and reports auth errors', async () => {
  const requests = [];
  const transport = createGatewayTransport({
    getKey: () => 'device-passphrase',
    fetch: async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ data: 'nexus-single-user-gateway' }));
    }
  });
  assert.equal(await transport.getUserId(), 'nexus-single-user-gateway');
  assert.equal(requests[0].url, '/api/state');
  assert.equal(requests[0].init.headers['X-Nexus-Key'], 'device-passphrase');
  assert.deepEqual(JSON.parse(requests[0].init.body), { action: 'brain_identity' });

  const locked = createGatewayTransport({ getKey: () => null, fetch: async () => assert.fail('must not fetch without key') });
  await assert.rejects(locked.getUserId(), { kind: 'auth' });
  const rejected = createGatewayTransport({ getKey: () => 'device-passphrase', fetch: async () => new Response('{"error":"NEXUS key required"}', { status: 401 }) });
  await assert.rejects(rejected.getUserId(), { status: 401, kind: 'auth' });
});

test('two local stores sync events and deletion tombstones through the gateway contract', async () => {
  const server = gateway();
  const first = makeDevice(server);
  const second = makeDevice(server);
  const event = await first.store.logEvent({ region: 'focus', weight: 3, note: 'gateway sync' });
  const pushed = await first.sync.sync();
  assert.equal(pushed.ok, true);
  assert.equal(server.events.size, 1);
  await second.sync.sync();
  assert.equal(second.store.getEvents().length, 1);
  assert.equal(second.store.getEvents()[0].id, event.id);

  first.store.deleteEvent(event.id);
  await first.sync.sync();
  assert.ok(server.events.get(event.id).deleted_at);
  await second.sync.sync();
  assert.equal(second.store.getEvents().length, 0);
  assert.ok(server.calls.includes('brain_push_deletes'));
  first.sync.destroy();
  second.sync.destroy();
});
