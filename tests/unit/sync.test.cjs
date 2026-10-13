const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function runtime(remote = new Map(), initial = [], options = {}) {
  const values = new Map(initial); const handlers = {};
  // RPC mock: get_state / set_state backed by `remote`, mirroring the
  // passphrase-gated SECURITY DEFINER functions in supabase/migrations.
  let passphrase = 'test-passphrase';
  const client = {
    rpc(fn, args = {}) {
      if (options.hang) return new Promise(() => {});
      if (fn === 'get_state') {
        const row = remote.has(args.p_key) ? { key: args.p_key, data: remote.get(args.p_key), updated_at: '2026-01-01T00:00:00Z' } : null;
        return Promise.resolve({ data: row, error: null });
      }
      if (fn === 'set_state') {
        if (options.failSet) return Promise.resolve({ data: null, error: { code: 'XX000', message: 'write failed' } });
        if (!args.p_insert_only || !remote.has(args.p_key)) remote.set(args.p_key, args.p_data);
        return Promise.resolve({ data: '2026-01-01T00:00:00Z', error: null });
      }
      if (fn === 'nexus_state_updated_at') return Promise.resolve({ data: null, error: null });
      if (fn === 'get_events') return Promise.resolve({ data: [], error: null });
      if (fn === 'append_events') return Promise.resolve({ data: 0, error: null });
      return Promise.resolve({ data: null, error: null });
    }
  };
  const context = { console, setTimeout, clearTimeout, Map, Set, Promise, Date, Math, JSON, AbortController, Response, Object, Array,
    navigator: { onLine: true }, document: { readyState: 'loading', addEventListener: () => {} },
    localStorage: {
      getItem: k => values.get(k) != null ? values.get(k) : null,
      setItem: (k, v) => values.set(k, v),
      removeItem: k => values.delete(k),
      key: i => Array.from(values.keys())[i],
      get length() { return values.size; }
    },
    window: { addEventListener: (name, fn) => (handlers[name] ||= []).push(fn), prompt: () => passphrase },
    mockImport: options.import || (() => Promise.resolve({ createClient: () => client })) };
  const source = fs.readFileSync('src/scripts/sync.js', 'utf8').replaceAll('__SUPABASE_URL__', 'https://test.invalid').replaceAll('__SUPABASE_KEY__', 'test-key').replace("import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm')", 'mockImport()');
  vm.runInNewContext(options.timeout ? source.replace('const TIMEOUT = 10000;', 'const TIMEOUT = 20;') : source, context);
  return { nx: context.window.NexusSync, context, values, remote, client, emit: name => (handlers[name] || []).forEach(fn => fn()) };
}
async function unlock(r) { r.nx.setPassphrase('test-passphrase'); await r.nx.flush(); }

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
  const original = r.client.rpc;
  r.client.rpc = (fn, args) => {
    if (fn !== 'get_state') return original(fn, args);
    reads++;
    return new Promise(resolve => { release = () => resolve({ data: { data: { old: true } }, error: null }); });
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
  r.client.rpc = (fn, args) => {
    if (fn === 'set_state') return new Promise(resolve => { release = () => { r.remote.set(args.p_key, args.p_data); resolve({ data: null, error: null }); }; });
    if (fn === 'get_state') return Promise.resolve({ data: null, error: null });
    return Promise.resolve({ data: null, error: null });
  };
  const first = r.nx.save('x', 1); await new Promise(resolve => setTimeout(resolve, 0));
  const second = r.nx.save('x', 2); release(); await first; await second;
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1'))[0].data, 2);
  // Drain scheduled retry before test teardown.
  await new Promise(resolve => setTimeout(resolve, 5)); release(); await r.nx.flush();
  assert.equal(r.remote.get('x'), 2);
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
  await second.nx.flush();
  assert.equal(second.remote.get('wellness:sleep')[0].dur, 9);
});
test('hung CDN import settles offline instead of pending', async () => {
  const r = runtime(new Map(), [], { timeout: true, import: () => new Promise(() => {}) });
  r.nx.setPassphrase('test-passphrase');
  r.context.window.prompt = () => 'test-passphrase';
  await r.nx.load('empty'); assert.equal(r.nx.getStatus(), 'offline');
});
test('hung queries time out and keep offline writes queued', async () => {
  const r = runtime(new Map(), [], { timeout: true, hang: true });
  r.nx.setPassphrase('test-passphrase');
  r.context.window.prompt = () => 'test-passphrase';
  await r.nx.load('empty');
  r.client.rpc = () => new Promise(() => {});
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
  r.client.rpc = fn => {
    if (fn === 'get_state') return new Promise(resolve => { release = () => resolve({ data: { data: { old: true } }, error: null }); });
    return Promise.resolve({ data: null, error: null });
  };
  const pending = r.nx.hydrate('x', remote => remote); await new Promise(resolve => setTimeout(resolve, 0));
  r.context.navigator.onLine = false; await r.nx.save('x', { edited: true }); release(); await pending;
  assert.equal(JSON.parse(r.values.get('x')).edited, true);
});
test('missing passphrase gates remote access and prompts once per device', async () => {
  const r = runtime();
  let prompts = 0;
  r.context.window.prompt = () => { prompts++; return 'test-passphrase'; };
  // First call prompts and stores the passphrase in localStorage.
  const saved = await r.nx.save('x', 1);
  assert.equal(prompts, 1);
  assert.ok(r.values.get('nexus_passphrase_v1'));
  assert.equal(r.remote.get('x'), 1);
  assert.equal(r.nx.getStatus(), 'synced');
  assert.equal(JSON.stringify(saved), JSON.stringify({ ok: true, local: true, queued: false, error: null }));
});
test('rejected passphrase is dropped until the user re-enters it', async () => {
  const r = runtime();
  r.nx.setPassphrase('test-passphrase');
  r.client.rpc = () => Promise.resolve({ data: null, error: { code: 'P1001', message: 'Passphrase required' } });
  r.context.window.prompt = () => null; // simulates the user declining the re-prompt
  assert.equal(await r.nx.flush(), false);
  assert.equal(r.nx.getPassphrase(), null);
  assert.equal(r.nx.getStatus(), 'locked');
  // A later successful prompt re-arms the client without any re-registration.
  r.context.window.prompt = () => 'test-passphrase';
  r.client.rpc = (fn, args) => {
    if (fn === 'set_state') { r.remote.set(args.p_key, args.p_data); return Promise.resolve({ data: null, error: null }); }
    return Promise.resolve({ data: null, error: null });
  };
  assert.equal(await r.nx.flush(), true);
  assert.equal(r.nx.getStatus(), 'synced');
});
test('too-short passphrase prompt answer is ignored', async () => {
  const r = runtime();
  r.context.window.prompt = () => 'short';
  const result = await r.nx.save('x', 1);
  assert.equal(r.nx.getPassphrase(), null);
  assert.equal(result.ok, false);
  assert.equal(r.nx.getStatus(), 'locked');
  assert.equal(JSON.parse(r.values.get('nexus_sync_queue_v1')).length, 1);
});
