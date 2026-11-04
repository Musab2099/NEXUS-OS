const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function runtime(remote = new Map(), initial = [], options = {}) {
  const values = new Map(initial); const handlers = {};
  // Same-origin /api/state mock transport backed by `remote`.
  let nexusKey = 'test-key-value';
  const rpcCounts = new Map();
  const rpc = (fn, args = {}) => {
      rpcCounts.set(fn, (rpcCounts.get(fn) || 0) + 1);
      if (options.hang) return new Promise(() => {});
      if (fn === 'get_state') {
        const row = remote.has(args.p_key) ? { key: args.p_key, data: remote.get(args.p_key), updated_at: '2026-01-01T00:00:00Z' } : null;
        return Promise.resolve({ data: row ? [row] : [], error: null });
      }
      if (fn === 'set_state') {
        if (options.failSet) return Promise.resolve({ data: null, error: { code: 'XX000', message: 'write failed' } });
        // Mirrors the set_state RPC: null data deletes the row.
        if (args.p_data === null) remote.delete(args.p_key);
        else if (!args.p_insert_only || !remote.has(args.p_key)) remote.set(args.p_key, args.p_data);
        return Promise.resolve({ data: '2026-01-01T00:00:00Z', error: null });
      }
      if (fn === 'nexus_state_updated_at') return Promise.resolve({ data: null, error: null });
      if (fn === 'get_events') return Promise.resolve({ data: [], error: null });
      if (fn === 'append_events') return Promise.resolve({ data: 0, error: null });
      return Promise.resolve({ data: null, error: null });
    };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const context = { console, setTimeout, clearTimeout, Map, Set, Promise, Date, Math, JSON, AbortController, Response, Object, Array, CustomEvent,
    navigator: { onLine: true }, document: { readyState: 'loading', addEventListener: () => {} },
    localStorage: {
      getItem: k => values.get(k) != null ? values.get(k) : null,
      setItem: (k, v) => values.set(k, v),
      removeItem: k => values.delete(k),
      key: i => Array.from(values.keys())[i],
      get length() { return values.size; }
    },
    window: {
      addEventListener: (name, fn) => (handlers[name] ||= []).push(fn),
      dispatchEvent: event => { (handlers[event.type] || []).forEach(fn => fn(event)); return true; },
      prompt: () => nexusKey
    },
    mockStateRpc: rpc,
    fetch: async (url, init) => {
      assert.equal(url, '/api/state');
      assert.equal(init.headers['X-Nexus-Key'], JSON.parse(values.get('nexus_passphrase_v1') || 'null') || 'test-key-value');
      if (options.hangFetch) return new Promise(() => {});
      const body = JSON.parse(init.body);
      const requestHeaders = init.headers;
      assert.equal(requestHeaders['Content-Type'], 'application/json');
      assert.equal(init.cache, 'no-store');
      const expectedKeys = body.action === 'read' || body.action === 'probe' ? ['action', 'key'] : body.action === 'write' ? ['action', 'data', 'key', ...(body.insertOnly === undefined ? [] : ['insertOnly'])] : body.action === 'events_read' ? ['action', 'since'] : ['action', 'events'];
      assert.deepEqual(Object.keys(body).sort(), expectedKeys.sort());
      if (body.insertOnly !== undefined) assert.equal(typeof body.insertOnly, 'boolean');
      const fn = { read: 'get_state', write: 'set_state', probe: 'nexus_state_updated_at', events_read: 'get_events', events_append: 'append_events' }[body.action];
      const result = await context.mockStateRpc(fn, { p_key: body.key, p_data: body.data, p_insert_only: body.insertOnly, p_since: body.since, events: body.events });
      return new Response(JSON.stringify({ data: result.data }), { status: result.error ? (result.error.code === 'P1001' ? 401 : 500) : 200 });
    } };
  const source = fs.readFileSync('src/scripts/sync.js', 'utf8');
  vm.runInNewContext(options.timeout ? source.replace('const TIMEOUT = 10000;', 'const TIMEOUT = 20;') : source, context);
  return { nx: context.window.NexusSync, context, values, remote, rpcCounts, emit: name => (handlers[name] || []).forEach(fn => fn()) };
}
async function unlock(r) { r.nx.setPassphrase('test-key-value'); await r.nx.flush(); }

test('offline writes collapse, load protects pending local data, reconnect flushes', async () => {
  const r = runtime(new Map([['x', { old: true }]]));
  await unlock(r);
  r.context.navigator.onLine = false;
  await r.nx.save('x', { count: 1 }); await r.nx.save('x', { count: 2 });
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1')).length, 1);
  assert.equal((await r.nx.load('x')).data.count, 2);
  r.context.navigator.onLine = true; r.emit('online'); await r.nx.flush();
  assert.equal(r.remote.get('x').count, 2); assert.equal(r.nx.getStatus(), 'synced');
});
test('simultaneous same-key reads share one RPC without losing a newer local write', async () => {
  const r = runtime();
  await unlock(r);
  let reads = 0, release;
  const original = r.context.fetch;
  r.context.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action !== 'read') return original(url, init);
    reads++;
    return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ data: [{ data: { old: true } }] }), { status: 200 })); });
  };
  const first = r.nx.load('shared'), second = r.nx.load('shared');
  assert.equal(first, second);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reads, 1);
  r.context.navigator.onLine = false;
  await r.nx.save('shared', { newer: true });
  release();
  assert.equal((await first).source, 'local');
  assert.equal((await second).data.newer, true);
});

test('hydrate captures local data before remote mirror updates', async () => {
  const r = runtime(new Map([['x', [1]]])); r.values.set('x', '[2]');
  await unlock(r);
  await r.nx.hydrate('x', (remote, local) => remote.concat(local));
  assert.deepEqual(JSON.parse(r.values.get('x')), [1, 2]);
});
test('new writes arriving during flush survive its acknowledgement', async () => {
  const r = runtime();
  await unlock(r);
  let release;
  r.context.mockStateRpc = (fn, args) => {
    if (fn === 'set_state') return new Promise(resolve => { release = () => { r.remote.set(args.p_key, args.p_data); resolve({ data: null, error: null }); }; });
    if (fn === 'get_state') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  };
  const first = r.nx.save('x', 1); await new Promise(resolve => setTimeout(resolve, 0));
  const second = r.nx.save('x', 2); release(); await first; await second;
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1'))[0].data, 2);
  // Drain scheduled retry before test teardown.
  await new Promise(resolve => setTimeout(resolve, 5)); release(); await r.nx.flush();
  assert.equal(r.remote.get('x'), 2);
});
test('restore replaces an in-flight write and survives its acknowledgement', async () => {
  const r = runtime();
  await unlock(r);
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const original = r.context.mockStateRpc;
  r.context.mockStateRpc = (fn, args) => {
    if (fn === 'set_state' && args.p_key === 'long_goals_v1' && !release) {
      return new Promise(resolve => { release = () => { r.remote.set(args.p_key, args.p_data); resolve({ data: null, error: null }); }; started(); });
    }
    return original(fn, args);
  };
  const old = r.nx.save('long_goals_v1', [{ title: 'old' }]);
  await waiting;
  const restored = r.nx.restore({ long_goals_v1: [{ title: 'restored' }] });
  assert.equal(JSON.parse(r.values.get('long_goals_v1'))[0].title, 'restored');
  release();
  await old;
  assert.equal((await restored).queued, 0);
  assert.equal(r.remote.get('long_goals_v1')[0].title, 'restored');
});

test('restore rolls back local data and preserves the previous queue on storage failure', async () => {
  const r = runtime(new Map(), [['long_goals_v1', '[{"title":"old"}]'], ['nexus-theme', 'nexus-dark']]);
  r.context.navigator.onLine = false;
  const original = r.context.localStorage.setItem;
  r.context.localStorage.setItem = (key, value) => {
    if (key === 'nexus_sync_queue_v1') throw new Error('quota exceeded');
    original(key, value);
  };
  assert.throws(() => r.nx.restore({ long_goals_v1: [{ title: 'new' }] }, { 'nexus-theme': 'arctic-white' }), /Restore failed/);
  assert.equal(r.values.get('long_goals_v1'), '[{"title":"old"}]');
  assert.equal(r.values.get('nexus-theme'), 'nexus-dark');
  assert.equal(r.values.has('nexus_sync_queue_v1'), false);
});

test('backfill inserts missing data once, never overwrites remote, ignores private config', async () => {
  const r = runtime(new Map([['grind_log_v1', { logs: ['remote'] }]]), [
    ['grind_log_v1', JSON.stringify({ logs: ['old'] })], ['wellness:sleep', '[{"date":"2026-09-30","dur":8}]'], ['nexus_health_github_config_v1', '{"token":"not-for-sync"}']
  ]);
  await unlock(r);
  await r.nx.load('empty');
  assert.equal(r.remote.get('grind_log_v1').logs[0], 'remote');
  assert.equal(r.remote.get('wellness:sleep')[0].dur, 8);
  assert.equal(r.remote.has('nexus_health_github_config_v1'), false);
  assert.ok(JSON.parse(r.values.get('nexus_backfill_v1')).completedAt);
  r.remote.set('wellness:sleep', [{ dur: 9 }]);
  r.emit('online'); await r.nx.load('empty');
  assert.equal(r.remote.get('wellness:sleep')[0].dur, 9);
  const second = runtime(r.remote, Array.from(r.values));
  second.context.localStorage.setItem('nexus_passphrase_v1', JSON.stringify('test-key-value'));
  await second.nx.flush();
  assert.equal(second.remote.get('wellness:sleep')[0].dur, 9);
});
test('hung gateway fetch settles offline instead of pending', async () => {
  const r = runtime(new Map(), [], { timeout: true, hangFetch: true });
  r.nx.setPassphrase('test-key-value');
  r.context.window.prompt = () => 'test-key-value';
  await r.nx.load('empty'); assert.equal(r.nx.getStatus(), 'offline');
});
test('hung gateway writes time out and remain queued', async () => {
  const r = runtime(new Map(), [], { timeout: true, hangFetch: true });
  r.nx.setPassphrase('test-key-value');
  r.context.window.prompt = () => 'test-key-value';
  await r.nx.load('empty');
  await r.nx.save('x', 1); assert.equal(r.nx.getStatus(), 'offline');
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1')).length, 1);
});
test('empty reconnect finishes with a settled status', async () => {
  const r = runtime();
  await unlock(r);
  r.emit('online'); await r.nx.flush();
  assert.equal(r.nx.getStatus(), 'synced');
});
test('hydration cannot wipe writes made while a read is pending', async () => {
  const r = runtime();
  await unlock(r);
  let release;
  const originalFetch = r.context.fetch;
  r.context.fetch = (url, init) => {
    if (JSON.parse(init.body).action === 'read') return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ data: [{ data: { old: true } }] }), { status: 200 })); });
    return originalFetch(url, init);
  };
  const pending = r.nx.hydrate('x', remote => remote); await new Promise(resolve => setTimeout(resolve, 0));
  r.context.navigator.onLine = false; await r.nx.save('x', { edited: true }); release(); await pending;
  assert.equal(JSON.parse(r.values.get('x')).edited, true);
});
test('missing NEXUS key gates remote access and prompts once per device', async () => {
  const r = runtime();
  let prompts = 0;
  r.context.window.prompt = () => { prompts++; return 'test-key-value'; };
  // First call prompts once and stores the device key in localStorage.
  const saved = await r.nx.save('x', 1);
  assert.equal(prompts, 1);
  assert.ok(r.values.get('nexus_passphrase_v1'));
  assert.equal(r.rpcCounts.get('set_state'), 1);
  assert.equal(r.remote.get('x'), 1);
  assert.equal(r.nx.getStatus(), 'synced');
  assert.equal(JSON.stringify(saved), JSON.stringify({ ok: true, local: true, queued: false, error: null }));
});
test('rejected NEXUS key is dropped until the user re-enters it', async () => {
  const r = runtime();
  r.nx.setPassphrase('test-key-value');
  r.context.fetch = async () => new Response(JSON.stringify({ error: 'NEXUS key required' }), { status: 401 });
  r.context.window.prompt = () => null; // simulates the user declining the re-prompt
  assert.equal(await r.nx.flush(), false);
  assert.equal(r.nx.getPassphrase(), null);
  assert.equal(r.nx.getStatus(), 'locked');
  // A later successful prompt re-arms the client without any re-registration.
  r.context.window.prompt = () => 'test-key-value';
  r.context.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'write') r.remote.set(body.key, body.data);
    return new Response(JSON.stringify({ data: null }), { status: 200 });
  };
  assert.equal(await r.nx.flush(), true);
  assert.equal(r.nx.getStatus(), 'synced');
});
test('deleting a key propagates to another device that still holds a copy', async () => {
  const r = runtime(new Map([['x', { v: 1 }]]), [['x', JSON.stringify({ v: 1 })]]);
  await unlock(r);
  await r.nx.load('x');
  const deleted = await r.nx.remove('x');
  assert.equal(deleted.ok, true);
  assert.equal(r.remote.has('x'), false);
  assert.ok(r.remote.get('nexus_deletions_v1').x > 0);
  assert.equal(r.values.has('x'), false);

  // Device B shares the cloud and still holds the copy from before the delete.
  const b = runtime(r.remote, [['x', JSON.stringify({ v: 1 })], ['nexus_passphrase_v1', JSON.stringify('test-key-value')]]);
  const loaded = await b.nx.load('x');
  assert.equal(loaded.deleted, true);
  assert.equal(loaded.data, null);
  assert.equal(b.values.has('x'), false);
});

test('a delete from another device tells open pages which keys to redraw', async () => {
  const at = Date.now() + 60000;
  const remote = new Map([['x', { v: 1 }], ['nexus_deletions_v1', { x: at }]]);
  const r = runtime(remote, [['nexus_passphrase_v1', JSON.stringify('test-key-value')], ['x', JSON.stringify({ v: 1 })]]);
  const seen = [];
  r.context.window.addEventListener('nexus:sync-deleted', event => seen.push(event.detail.keys));
  await r.nx.syncDeletions();
  await new Promise(resolve => setTimeout(resolve, 0));
  // Keys cross the vm realm, so compare as plain strings.
  assert.deepEqual(seen.map(keys => keys.join(',')), ['x']);
  assert.equal(r.values.has('x'), false);
});

test('an open page is not told to redraw when nothing was deleted', async () => {
  const remote = new Map([['x', { v: 1 }], ['nexus_deletions_v1', { y: Date.now() + 60000 }]]);
  const r = runtime(remote, [['nexus_passphrase_v1', JSON.stringify('test-key-value')], ['x', JSON.stringify({ v: 1 })]]);
  const seen = [];
  r.context.window.addEventListener('nexus:sync-deleted', event => seen.push(event.detail.keys));
  await r.nx.syncDeletions();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(seen, []);
  assert.equal(r.values.has('x'), true);
});

test('backfill never resurrects data deleted on another device', async () => {
  const remote = new Map([['x', { v: 1 }]]);
  const a = runtime(remote, [['nexus_passphrase_v1', JSON.stringify('test-key-value')], ['x', JSON.stringify({ v: 1 })]]);
  await a.nx.load('x');
  assert.equal(JSON.parse(a.values.get('x')).v, 1);
  await a.nx.remove('x');

  // A device that only holds the legacy local copy comes online after the delete.
  const c = runtime(remote, [['nexus_passphrase_v1', JSON.stringify('test-key-value')], ['x', JSON.stringify({ v: 1 })]]);
  await c.nx.load('empty');
  assert.equal(remote.has('x'), false);
  assert.equal(c.values.has('x'), false);
  assert.ok(JSON.parse(c.values.get('nexus_backfill_v1')).completedAt);
});

test('an edit newer than a cloud delete re-creates the key and clears the delete log', async () => {
  const at = Date.now() - 60000;
  const remote = new Map([['nexus_deletions_v1', { x: at }]]);
  const r = runtime(remote, [['nexus_passphrase_v1', JSON.stringify('test-key-value')]]);
  const saved = await r.nx.save('x', { mine: true });
  assert.equal(saved.ok, true);
  remote.set('nexus_deletions_v1', { x: at }); // another device republishes the older delete
  await r.nx.syncDeletions();
  await r.nx.flush();
  assert.equal(remote.get('nexus_deletions_v1').x, undefined);
  const loaded = await r.nx.load('x');
  assert.equal(loaded.deleted, undefined);
  assert.equal(loaded.data.mine, true);
});

test('an offline delete is queued and removes the row on reconnect', async () => {
  const r = runtime(new Map([['x', { v: 1 }]]));
  await unlock(r);
  r.context.navigator.onLine = false;
  const result = await r.nx.remove('x');
  assert.equal(result.ok, false);
  assert.equal(result.queued, true);
  assert.ok(JSON.parse(r.values.get('nexus_deletions_v1')).x > 0);
  r.context.navigator.onLine = true; r.emit('online'); await r.nx.flush();
  assert.equal(r.remote.has('x'), false);
  assert.ok(r.remote.get('nexus_deletions_v1').x > 0);
  assert.equal(r.nx.getStatus(), 'synced');
});

test('restore treats a null value as a synced deletion', async () => {
  const seed = JSON.stringify({ date: '2026-03-01', rating: 8 });
  const r = runtime(new Map([['facescan_last_scan', { date: '2026-03-01', rating: 8 }]]), [['facescan_last_scan', seed]]);
  await unlock(r);
  const result = await r.nx.restore({ facescan_last_scan: null });
  assert.equal(result.queued, 0);
  assert.equal(r.values.has('facescan_last_scan'), false);
  assert.equal(r.remote.has('facescan_last_scan'), false);
  assert.ok(r.remote.get('nexus_deletions_v1').facescan_last_scan > 0);
});

test('too-short NEXUS key prompt answer is ignored', async () => {
  const r = runtime();
  r.context.window.prompt = () => 'short';
  const result = await r.nx.save('x', 1);
  assert.equal(r.nx.getPassphrase(), null);
  assert.equal(result.ok, false);
  assert.equal(r.nx.getStatus(), 'locked');
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1')).length, 1);
});
