// NEXUS single-user local-first sync. Credentials are injected only at build.
// Remote access is passphrase-gated: every read/write goes through the
// get_state/set_state SECURITY DEFINER RPCs (see supabase/migrations). The
// passphrase is stored locally in localStorage and prompted once per device.
(function initNexusSync() {
  'use strict';
  const QUEUE_KEY = 'nexus_sync_queue_v1';
  const PASS_KEY = 'nexus_passphrase_v1';
  const URL = '__SUPABASE_URL__';
  const KEY = '__SUPABASE_KEY__';
  const TIMEOUT = 10000;
  let clientPromise = null, client = null, inflight = 0, lastOk = null;
  let flushPromise = null, serial = Promise.resolve();
  const listeners = [];
  const revisions = new Map();
  const loads = new Map();
  function read(key, fallback) { try { const value = JSON.parse(localStorage.getItem(key)); return value == null ? fallback : value; } catch (_) { return fallback; } }
  function write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (error) { console.warn('[NEXUS sync] local save failed', error); return false; } }
  function online() { return navigator.onLine !== false; }
  function getPass() { const value = read(PASS_KEY, null); return typeof value === 'string' && value.length ? value : null; }
  function isAuthError(error) { return !!error && (error.code === 'P1001' || error.code === 'P0003' || error.code === 'P0004' || /passphrase/i.test(error.message || '')); }
  function clearPass() { try { localStorage.removeItem(PASS_KEY); } catch (_) {} client = null; clientPromise = null; }
  function setPassphrase(value) {
    if (typeof value !== 'string' || value.length < 8) return false;
    write(PASS_KEY, value); client = null; clientPromise = null; notify(); return true;
  }
  function ensurePass() {
    const stored = getPass();
    if (stored) return stored;
    if (typeof window.prompt !== 'function') return null;
    let answer = null;
    try { answer = window.prompt('Enter your NEXUS sync passphrase (stored on this device):'); } catch (_) { return null; }
    if (typeof answer !== 'string' || answer.length < 8) return null;
    write(PASS_KEY, answer);
    return answer;
  }
  function queue() { const q = read(QUEUE_KEY, []); return Array.isArray(q) ? q.filter(e => e && typeof e.key === 'string') : []; }
  function status() {
    if (inflight) return 'pending';
    if (!getPass()) return 'locked'; // a rejected passphrase outranks the connectivity signal
    if (!online() || lastOk === false) return 'offline';
    return queue().length || lastOk == null ? 'pending' : 'synced';
  }
  function notify() { listeners.slice().forEach(fn => { try { fn(status()); } catch (_) {} }); }
  function bounded(promise) {
    let timer;
    return Promise.race([Promise.resolve(promise), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('NEXUS sync timed out')), TIMEOUT); })]).finally(() => clearTimeout(timer));
  }
  async function timedFetch(input, init) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    const outer = init && init.signal;
    const abort = () => controller.abort();
    if (outer) { if (outer.aborted) abort(); else outer.addEventListener('abort', abort, { once: true }); }
    try {
      const response = await fetch(input, Object.assign({}, init, { signal: controller.signal }));
      // Keep the timeout active while consuming the response body.
      const body = await response.arrayBuffer();
      return new Response([204, 205, 304].includes(response.status) ? null : body, { status: response.status, statusText: response.statusText, headers: response.headers });
    } finally { clearTimeout(timer); if (outer) outer.removeEventListener('abort', abort); }
  }
  function getClient() {
    if (client) return Promise.resolve(client);
    if (clientPromise) return clientPromise;
    if (URL.includes('__SUPABASE') || KEY.includes('__SUPABASE') || !URL || !KEY) return Promise.reject(new Error('Supabase credentials missing'));
    const pass = getPass();
    if (!pass) return Promise.reject(new Error('Passphrase missing'));
    clientPromise = bounded(import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm'))
      .then(mod => {
        client = mod.createClient(URL, KEY, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { fetch: timedFetch, headers: { 'x-nexus-passphrase': pass } }
        });
        return client;
      })
      .catch(error => { clientPromise = null; throw error; });
    return clientPromise;
  }
  // Calls a passphrase-gated SECURITY DEFINER RPC. A rejected passphrase is
  // cleared so the next flush prompts again instead of retrying forever.
  async function rpc(fn, args) {
    const pass = ensurePass();
    if (!pass) throw new Error('Passphrase missing');
    let result;
    try {
      const sb = await getClient();
      result = await bounded(sb.rpc(fn, args));
    } catch (error) {
      if (isAuthError(error)) clearPass();
      throw error;
    }
    if (result.error) {
      if (isAuthError(result.error)) clearPass();
      throw Object.assign(new Error(result.error.message || 'RPC failed'), result.error);
    }
    lastOk = true;
    return result.data;
  }
  function enqueue(key, data) {
    const entry = { key, data, queuedAt: Date.now(), id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) };
    write(QUEUE_KEY, queue().filter(e => e.key !== key).concat(entry)); notify(); return entry;
  }
  function removeSent(entries) {
    const ids = new Set(entries.map(e => e.id || JSON.stringify(e)));
    write(QUEUE_KEY, queue().filter(e => !ids.has(e.id || JSON.stringify(e)))); notify();
  }
  function serialize(task) { const result = serial.then(task, task); serial = result.catch(() => {}); return result; }
  function flushQueue() {
    if (flushPromise) return flushPromise;
    flushPromise = serialize(async () => {
      if (!online()) { notify(); return false; }
      const snapshot = queue();
      inflight++; notify();
      try {
        if (!snapshot.length) { await rpc('nexus_state_updated_at', { p_key: '__probe__' }); return true; }
        for (const entry of snapshot) await rpc('set_state', { p_key: entry.key, p_data: entry.data });
        removeSent(snapshot); return true;
      } catch (error) {
        lastOk = false;
        if (!getPass() && online()) { notify(); return false; } // wrong passphrase: stays locked, data retained
        console.warn('[NEXUS sync] writes retained for retry', error);
        return false;
      }
      finally { inflight--; notify(); }
    }).finally(() => { flushPromise = null; if (lastOk === true && queue().length && online()) setTimeout(flushQueue, 0); });
    return flushPromise;
  }
  function save(key, data) {
    const local = write(key, data);
    revisions.set(key, (revisions.get(key) || 0) + 1);
    const entry = enqueue(key, JSON.parse(JSON.stringify(data)));
    return flushQueue().then(ok => ({ ok: ok && !queue().some(e => e.id === entry.id), local, queued: queue().some(e => e.key === key), error: ok ? null : new Error('Remote save pending') }));
  }
  function load(key) {
    const revision = revisions.get(key) || 0;
    const pending = loads.get(key);
    if (pending && pending.revision === revision) return pending.promise;
    const promise = loadRemote(key).finally(() => { if (loads.get(key)?.promise === promise) loads.delete(key); });
    loads.set(key, { revision, promise });
    return promise;
  }
  async function loadRemote(key) {
    await backfillPromise;
    const revision = revisions.get(key) || 0;
    if (!online() || !getPass() || queue().some(e => e.key === key)) return { data: read(key, null), source: 'local', error: null };
    inflight++; notify();
    try {
      const rows = await rpc('get_state', { p_key: key });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (revision !== (revisions.get(key) || 0) || queue().some(e => e.key === key)) return { data: read(key, null), source: 'local', error: null };
      if (row && row.data != null) { write(key, row.data); return { data: row.data, source: 'remote', error: null }; }
      return { data: read(key, null), source: 'local', error: null };
    } catch (error) {
      if (!isAuthError(error)) lastOk = false;
      if (getPass()) console.warn('[NEXUS sync] load failed; using local copy', error);
      return { data: read(key, null), source: 'local', error };
    }
    finally { inflight--; notify(); }
  }
  async function hydrate(key, merge) {
    const local = read(key, null); // Snapshot before load updates the mirror.
    const revision = revisions.get(key) || 0;
    const result = await load(key);
    if (revision !== (revisions.get(key) || 0)) return read(key, null);
    // A local/queued result must never be passed to a remote-wins merger.
    if (result.source !== 'remote') return result.data;
    const merged = typeof merge === 'function' ? merge(result.data, local) : result.data;
    if (merged != null && JSON.stringify(merged) !== JSON.stringify(result.data)) await save(key, merged);
    return merged;
  }
  // Insert-only backfill: an existing remote row always wins, even if a second
  // device inserts it between discovery and this request.
  const BACKFILL_KEY = 'nexus_backfill_v1';
  const fixedKeys = new Set(['ibrahim_gym_v1','ibrahim_gym_done','gym_pr_v1','gym_measurements_v1','gym_schedule_v1','grind_log_v1','cali_skills_v1','long_goals_v1','day_window_v1','wellness:habits','wellness:sleep','wellness:recovery','wellness:dreams','wellness:journal']);
  function isDataKey(key) { return fixedKeys.has(key) || /^wellness:done:\d{4}-\d{2}-\d{2}$/.test(key) || /^nexus_workout_\d{4}-\d{2}-\d{2}$/.test(key); }
  const legacyRows = [];
  try {
    for (let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i); if (!isDataKey(key)) continue;
      const data=read(key,null); if(data!=null) legacyRows.push({key,data});
    }
  } catch (_) {}
  async function backfill() {
    if(read(BACKFILL_KEY,false) || !online() || !getPass()) return false;
    inflight++;notify();
    try {
      for(const row of legacyRows) {
        const rows = await rpc('get_state', { p_key: row.key });
        const existing = Array.isArray(rows) ? rows[0] : rows;
        if (existing && existing.data != null) continue;
        await rpc('set_state', { p_key: row.key, p_data: row.data, p_insert_only: true });
      }
      write(BACKFILL_KEY,{completedAt:new Date().toISOString()});return true;
    } catch(error) { if(!getPass()) return false; lastOk=false; console.warn('[NEXUS sync] backfill will retry',error); return false; }
    finally {inflight--;notify();}
  }
  const backfillPromise=serialize(backfill);
  window.addEventListener('online',()=>serialize(backfill));

  window.NexusSync = {
    save, load, hydrate, flush: flushQueue, getStatus: status, isOnline: online,
    getPassphrase: getPass, setPassphrase,
    _rpc: rpc,
    _dropQueued: key => { write(QUEUE_KEY, queue().filter(e => e.key !== key)); notify(); },
    onStatusChange: fn => { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  };
  window.addEventListener('online', () => { lastOk = null; flushQueue(); });
  window.addEventListener('offline', notify);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => flushQueue(), { once: true });
  else setTimeout(flushQueue, 0);
})();
