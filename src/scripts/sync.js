// NEXUS single-user local-first sync. All remote access uses /api/state.
// The device key is stored locally; Supabase service credentials stay server-side.
(function initNexusSync() {
  'use strict';
  const QUEUE_KEY = 'nexus_sync_queue_v1';
  const PASS_KEY = 'nexus_passphrase_v1';
  const PROMPT_KEY = 'nexus_sync_prompt_v1'; // sessionStorage: auto-prompt asked at most once per session
  const TOMB_KEY = 'nexus_deletions_v1'; // synced delete log: { [key]: epochMs }
  const WRITE_KEY = 'nexus_sync_written_v1'; // device-local: last local write per key
  const TOMB_TTL = 15000;
  const TIMEOUT = 10000;
  let inflight = 0, lastOk = null;
  let tombCache = null, tombLoad = null, tombCheckedAt = 0;
  let flushPromise = null, serial = Promise.resolve();
  const listeners = [];
  const revisions = new Map();
  const loads = new Map();
  function read(key, fallback) { try { const value = JSON.parse(localStorage.getItem(key)); return value == null ? fallback : value; } catch (_) { return fallback; } }
  function write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (error) { console.warn('[NEXUS sync] local save failed', error); return false; } }
  function online() { return navigator.onLine !== false; }
  const UI_KEY = 'nexus_sync_ui_v1';
  let keyPrompt = null;
  const sessionFallback = { asked: false, rejected: false, rejectedShown: false };
  function readSession() {
    try {
      const raw = sessionStorage.getItem(PROMPT_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : sessionFallback;
    } catch (_) { return sessionFallback; }
  }
  function writeSession(update) {
    const next = Object.assign({}, readSession(), update);
    sessionFallback.asked = !!next.asked;
    sessionFallback.rejected = !!next.rejected;
    sessionFallback.rejectedShown = !!next.rejectedShown;
    try { sessionStorage.setItem(PROMPT_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  }
  function getPass() { const value = read(PASS_KEY, null); return typeof value === 'string' && value.trim().length ? value.trim() : null; }
  function isAuthError(error) { return !!error && (error.code === '401' || error.code === '403'); }
  function clearPass() { try { localStorage.removeItem(PASS_KEY); } catch (_) {} }
  function getKeyState() { if (getPass()) return 'set'; return readSession().rejected ? 'rejected' : 'missing'; }
  function setPassphrase(value) {
    const clean = typeof value === 'string' ? value.trim() : '';
    if (clean.length < 8) return false;
    if (!write(PASS_KEY, clean)) return false;
    writeSession({ asked: true, rejected: false });
    notify(); return true;
  }
  function closeKeyPrompt(value) {
    const open = keyPrompt;
    if (!open) return;
    keyPrompt = null;
    try { open.cleanup(); } catch (_) {}
    open.resolve(value);
  }
  function hasDom() {
    return typeof document !== 'undefined' && typeof document.createElement === 'function';
  }
  function canShowModal() {
    return hasDom() && !!document.body;
  }
  function showKeyModal(reason, onShown) {
    if (keyPrompt) return keyPrompt.promise;
    if (!hasDom()) {
      // Node/VM fallback: no DOM, so use window.prompt when a test provides one.
      let answer = null;
      if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
        if (typeof onShown === 'function') { try { onShown(); } catch (_) {} }
        try { answer = window.prompt(reason === 'wrong' ? 'Wrong NEXUS sync key. Enter it again:' : 'Enter your NEXUS sync key (stored on this device):'); } catch (_) { answer = null; }
      }
      const clean = typeof answer === 'string' ? answer.trim() : '';
      if (clean.length >= 8 && write(PASS_KEY, clean)) {
        writeSession({ asked: true, rejected: false });
        return Promise.resolve(clean);
      }
      return Promise.resolve(null);
    }
    if (!canShowModal()) {
      // The head script can ask for a prompt before the parser creates <body>.
      // Wait for DOMContentLoaded so the modal can be attached, and coalesce
      // any extra requests on this pending promise.
      let resolvePrompt;
      const promise = new Promise(resolve => { resolvePrompt = resolve; });
      let queued;
      const open = () => {
        if (keyPrompt !== queued) return;
        keyPrompt = null;
        showKeyModal(reason, onShown).then(value => queued.resolve(value));
      };
      queued = {
        promise,
        resolve: resolvePrompt,
        cleanup: () => { document.removeEventListener('DOMContentLoaded', open); }
      };
      keyPrompt = queued;
      document.addEventListener('DOMContentLoaded', open, { once: true });
      return promise;
    }
    const wrong = reason === 'wrong';
    const backdrop = document.createElement('div');
    backdrop.id = 'nxSyncKeyModal';
    backdrop.className = 'nx-sync-backdrop';
    const panel = document.createElement('form');
    panel.className = 'nx-sync-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'nxSyncKeyTitle');
    panel.setAttribute('aria-describedby', 'nxSyncKeyMessage');
    const title = document.createElement('h2');
    title.id = 'nxSyncKeyTitle'; title.className = 'nx-sync-title';
    title.textContent = wrong ? 'Wrong sync key' : 'Connect cloud sync';
    const message = document.createElement('p');
    message.id = 'nxSyncKeyMessage'; message.className = 'nx-sync-message';
    message.textContent = wrong
      ? 'The server rejected that key. Check the key and try again.'
      : 'Enter your NEXUS sync key. It is stored only on this device.';
    const label = document.createElement('label');
    label.className = 'nx-sync-label'; label.setAttribute('for', 'nxSyncKeyInput'); label.textContent = 'Sync key';
    const input = document.createElement('input');
    input.id = 'nxSyncKeyInput'; input.className = 'nx-sync-input';
    input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    const error = document.createElement('p');
    error.id = 'nxSyncKeyError'; error.className = 'nx-sync-error'; error.setAttribute('role', 'alert');
    const actions = document.createElement('div');
    actions.className = 'nx-sync-actions';
    const cancel = document.createElement('button');
    cancel.id = 'nxSyncKeyCancel'; cancel.type = 'button'; cancel.className = 'nx-sync-btn'; cancel.textContent = 'Cancel';
    const save = document.createElement('button');
    save.id = 'nxSyncKeySave'; save.type = 'submit'; save.className = 'nx-sync-btn is-primary'; save.textContent = 'Save key';
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); closeKeyPrompt(null); } };
    panel.addEventListener('submit', event => {
      event.preventDefault();
      const clean = input.value.trim();
      if (clean.length < 8) { error.textContent = 'That key is too short. Paste the full NEXUS sync key.'; input.focus(); return; }
      try { sessionStorage.setItem(UI_KEY, '1'); } catch (_) {}
      if (!setPassphrase(clean)) { error.textContent = 'This browser could not save the key.'; return; }
      closeKeyPrompt(clean);
      flushQueue().catch(() => {});
    });
    cancel.addEventListener('click', () => closeKeyPrompt(null));
    backdrop.addEventListener('mousedown', event => { if (event.target === backdrop) closeKeyPrompt(null); });
    document.addEventListener('keydown', onKey);
    actions.appendChild(cancel); actions.appendChild(save);
    panel.appendChild(title); panel.appendChild(message); panel.appendChild(label); panel.appendChild(input); panel.appendChild(error); panel.appendChild(actions);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    let resolvePrompt;
    const promise = new Promise(resolve => { resolvePrompt = resolve; });
    keyPrompt = {
      promise,
      resolve: resolvePrompt,
      cleanup: () => { document.removeEventListener('keydown', onKey); if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }
    };
    if (typeof onShown === 'function') { try { onShown(); } catch (_) {} }
    try { input.focus(); } catch (_) {}
    return promise;
  }
  function autoKeyPrompt(reason) {
    const flags = readSession();
    if (reason === 'wrong') {
      if (flags.rejectedShown) return Promise.resolve(null);
      writeSession({ asked: true, rejected: true });
      return showKeyModal('wrong', () => writeSession({ rejectedShown: true }));
    }
    if (flags.asked) return Promise.resolve(null);
    writeSession({ asked: true });
    return showKeyModal('normal');
  }
  function ensurePass() {
    const stored = getPass();
    if (stored) return Promise.resolve(stored);
    if (keyPrompt) return keyPrompt.promise;
    return autoKeyPrompt(readSession().rejected ? 'wrong' : 'normal');
  }
  function requestPassphrase() {
    if (keyPrompt) return keyPrompt.promise;
    return showKeyModal(readSession().rejected ? 'wrong' : 'normal');
  }
  function queue() { const q = read(QUEUE_KEY, []); return Array.isArray(q) ? q.filter(e => e && typeof e.key === 'string') : []; }
  // Deletions must be explicit. A removed cloud row is indistinguishable from a
  // key that never existed, so a delete records a tombstone in TOMB_KEY and
  // clears the mirrored row. Every device reads that log before hydrating or
  // backfilling, so cleared data stays cleared instead of being restored from
  // an offline copy on the next device that comes online.
  function tombstones() {
    if (tombCache) return tombCache;
    const stored = read(TOMB_KEY, null);
    tombCache = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    return tombCache;
  }
  function tombstoneAt(key) { const at = tombstones()[key]; return typeof at === 'number' && at > 0 ? at : 0; }
  function persistTombstones() { return write(TOMB_KEY, tombstones()); }
  function setTombstone(key, at) { tombstones()[key] = Math.max(at || 0, tombstoneAt(key)); return persistTombstones(); }
  function clearTombstone(key) {
    const map = tombstones();
    if (!Object.prototype.hasOwnProperty.call(map, key)) return false;
    delete map[key];
    persistTombstones();
    return true;
  }
  function writtenAt(key) { const map = read(WRITE_KEY, {}); const at = map && typeof map === 'object' ? map[key] : 0; return typeof at === 'number' ? at : 0; }
  function markWritten(key, at) {
    const map = read(WRITE_KEY, {});
    const next = map && typeof map === 'object' && !Array.isArray(map) ? Object.assign({}, map) : {};
    next[key] = at || Date.now();
    return write(WRITE_KEY, next);
  }
  // Open pages read local storage once per render, so a delete applied from
  // another device has to tell them to redraw. Deferred to a task so listeners
  // can call load()/hydrate() without joining the tombstone refresh in flight.
  function announceDeletions(keys) {
    if (!keys || !keys.length) return;
    const detail = { keys: keys.slice() };
    setTimeout(() => {
      try { window.dispatchEvent(new CustomEvent('nexus:sync-deleted', { detail })); } catch (_) {}
    }, 0);
  }
  function applyTombstone(key, at, removed) {
    if (!isRemovable(key) || !(at > 0)) return false;
    const pending = queue();
    // An edit or restore newer than the delete legitimately re-creates the key;
    // a queued deletion for the same key is not a newer edit.
    // Strictly newer only: on a timestamp tie the delete wins, which keeps
    // cleared data cleared instead of resurrecting it from an equal-time write.
    if (pending.some(entry => entry.key === key && !entry.deleted && (entry.queuedAt || 0) > at) || writtenAt(key) > at) {
      if (clearTombstone(key)) enqueue(TOMB_KEY, tombstones());
      return false;
    }
    let changed = false;
    try { if (localStorage.getItem(key) != null) { localStorage.removeItem(key); changed = true; } } catch (_) {}
    const kept = pending.filter(entry => entry.key !== key || entry.deleted || (entry.queuedAt || 0) > at);
    if (kept.length !== pending.length) write(QUEUE_KEY, kept);
    if (changed) {
      revisions.set(key, (revisions.get(key) || 0) + 1);
      notify();
      if (removed) removed.push(key); else announceDeletions([key]);
    }
    return changed;
  }
  // ── Item-level tombstones ─────────────────────────────────────────────────
  // Synced values hold lists (grind logs, skill sessions, sleep rows, workout
  // sessions…). Deleting one row used to be invisible to sync, so the other
  // device's union merge put it back. Every list item now carries a stable `id`
  // and `updatedAt`; deleting records {id: deletedAt} here, and an item is
  // hidden while deletedAt >= updatedAt. A later edit (updatedAt > deletedAt)
  // legitimately wins. Entries are collected after 30 days.
  const ITEM_TOMB_KEY = 'nexus_item_deletions_v1';
  const ITEM_TOMB_TTL = 30 * 24 * 60 * 60 * 1000;
  let itemCache = null, itemLoad = null, itemCheckedAt = 0;
  function isMap(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function itemTombstones() {
    if (itemCache) return itemCache;
    const stored = read(ITEM_TOMB_KEY, null);
    itemCache = isMap(stored) ? stored : {};
    return itemCache;
  }
  function persistItems() { return write(ITEM_TOMB_KEY, itemTombstones()); }
  // Identity ignores the sync fields, so a migrated item keeps its id across
  // edits and two devices migrating the same payload derive the same id.
  function canonical(value) {
    const walk = v => {
      if (Array.isArray(v)) return v.map(walk);
      if (isMap(v)) {
        const out = {};
        Object.keys(v).filter(k => k !== 'id' && k !== 'updatedAt').sort().forEach(k => { out[k] = walk(v[k]); });
        return out;
      }
      return v;
    };
    return JSON.stringify(walk(value));
  }
  function hashText(text) { let hash = 5381; for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0; return hash.toString(36); }
  function itemId(item) {
    if (typeof item.id === 'string' && item.id) return item.id;
    if (typeof item.sessionId === 'string' && item.sessionId) return item.sessionId;
    const text = canonical(item);
    return 'i' + hashText(text) + '-' + text.length.toString(36);
  }
  function eachItemList(value, visit) {
    if (Array.isArray(value)) {
      if (value.length && value.every(item => isMap(item) && Object.keys(item).length)) visit(value);
      value.forEach(entry => eachItemList(entry, visit));
      return;
    }
    if (isMap(value)) Object.keys(value).forEach(k => eachItemList(value[k], visit));
  }
  function indexItems(value) {
    const map = new Map();
    eachItemList(value, list => list.forEach(item => { const id = itemId(item); if (id) map.set(id, item); }));
    return map;
  }
  function applyItemTombstones(key, value) {
    const tomb = itemTombstones()[key];
    if (value == null || !isMap(tomb) || !Object.keys(tomb).length) return { value, changed: false };
    let changed = false;
    eachItemList(value, list => {
      for (let i = list.length - 1; i >= 0; i--) {
        const at = tomb[itemId(list[i])];
        if (at && !(Number(list[i].updatedAt) > at)) { list.splice(i, 1); changed = true; }
      }
    });
    return { value, changed };
  }
  // Adds ids/updatedAt and records a tombstone for every id that disappeared
  // since the previous local value. Runs on the cloned value, never the caller's.
  function prepareItems(key, previous, data) {
    const next = JSON.parse(JSON.stringify(data));
    const before = indexItems(previous);
    if (!isMap(itemTombstones()[key])) itemTombstones()[key] = {};
    const tomb = itemTombstones()[key];
    const now = Date.now();
    let changed = false;
    eachItemList(next, list => {
      list.forEach(item => {
        const id = itemId(item);
        const prior = before.get(id);
        const unchanged = prior && canonical(prior) === canonical(item);
        const priorAt = prior && Number(prior.updatedAt);
        item.id = id;
        item.updatedAt = unchanged && priorAt > 0 ? priorAt : now;
        if (tomb[id] && item.updatedAt > tomb[id]) { delete tomb[id]; changed = true; }
      });
    });
    const after = indexItems(next);
    for (const id of before.keys()) {
      if (!after.has(id) && !Object.prototype.hasOwnProperty.call(tomb, id)) { tomb[id] = now; changed = true; }
    }
    return { data: next, changed };
  }
  function collectItems(now) {
    const map = itemTombstones();
    const cutoff = now - ITEM_TOMB_TTL;
    let changed = false;
    for (const key of Object.keys(map)) {
      if (!isMap(map[key])) { delete map[key]; changed = true; continue; }
      for (const id of Object.keys(map[key])) {
        const at = map[key][id];
        if (typeof at !== 'number' || !(at > 0) || at < cutoff) { delete map[key][id]; changed = true; }
      }
      if (!Object.keys(map[key]).length) { delete map[key]; changed = true; }
    }
    if (changed) persistItems();
    return changed;
  }
  function pullItemTombstones(force) {
    collectItems(Date.now());
    if (!force && itemCheckedAt && Date.now() - itemCheckedAt < TOMB_TTL) return Promise.resolve(itemTombstones());
    if (itemLoad) return itemLoad;
    itemLoad = (async () => {
      if (!online() || !getPass()) return itemTombstones();
      try {
        const rows = await rpc('get_state', { p_key: ITEM_TOMB_KEY });
        const row = Array.isArray(rows) ? rows[0] : rows;
        const remote = row && isMap(row.data) ? row.data : {};
        let changed = false;
        for (const [key, entries] of Object.entries(remote)) {
          if (!isMap(entries)) continue;
          if (!isMap(itemTombstones()[key])) itemTombstones()[key] = {};
          const local = itemTombstones()[key];
          for (const [id, at] of Object.entries(entries)) {
            if (typeof at !== 'number' || !(at > 0)) continue;
            if (!(local[id] >= at)) { local[id] = at; changed = true; }
          }
        }
        if (changed) persistItems();
        // Prune expired entries only after the remote map is merged in, so a
        // push never drops tombstones this device has not seen yet.
        if (collectItems(Date.now())) { enqueue(ITEM_TOMB_KEY, itemTombstones()); flushQueue().catch(() => {}); }
        // Drop hidden rows from local storage so a direct localStorage render
        // (the pages read it synchronously) never shows a deleted item.
        const touched = [];
        for (const key of Object.keys(itemTombstones())) {
          const current = read(key, null);
          if (current == null) continue;
          if (applyItemTombstones(key, current).changed) {
            write(key, current);
            revisions.set(key, (revisions.get(key) || 0) + 1);
            touched.push(key);
          }
        }
        if (touched.length) { notify(); announceDeletions(touched); }
        itemCheckedAt = Date.now();
      } catch (error) {
        if (!isAuthError(error)) lastOk = false;
        console.warn('[NEXUS sync] item delete log unavailable; using local copy', error);
      }
      return itemTombstones();
    })().finally(() => { itemLoad = null; });
    return itemLoad;
  }
  function refreshTombstones(force) {
    if (!force && tombCheckedAt && Date.now() - tombCheckedAt < TOMB_TTL) return Promise.resolve(tombstones());
    if (tombLoad) return tombLoad;
    tombLoad = (async () => {
      if (!online() || !getPass()) return tombstones();
      try {
        const rows = await rpc('get_state', { p_key: TOMB_KEY });
        const row = Array.isArray(rows) ? rows[0] : rows;
        const remote = row && row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data : {};
        let changed = false;
        for (const [key, at] of Object.entries(remote)) {
          if (!isRemovable(key) || typeof at !== 'number' || !(at > 0)) continue;
          if (at > tombstoneAt(key)) { tombstones()[key] = at; changed = true; }
        }
        if (changed) persistTombstones();
        const removed = [];
        for (const [key, at] of Object.entries(tombstones())) applyTombstone(key, at, removed);
        announceDeletions(removed);
        tombCheckedAt = Date.now();
      } catch (error) {
        if (!isAuthError(error)) lastOk = false;
        console.warn('[NEXUS sync] delete log unavailable; using local copy', error);
      }
      return tombstones();
    })().finally(() => { tombLoad = null; });
    return tombLoad;
  }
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
  // Preserve the adapter contract without importing a browser database SDK.
  async function rpc(fn, args = {}) {
    const pass = await ensurePass();
    if (!pass) throw new Error('NEXUS key missing');
    const actions = { get_state: 'read', set_state: 'write', nexus_state_updated_at: 'probe', get_events: 'events_read', append_events: 'events_append' };
    if (!actions[fn]) throw new Error('Unsupported sync action');
    const body = { action: actions[fn], key: args.p_key, data: args.p_data, insertOnly: args.p_insert_only, since: args.p_since, events: args.events };
    const response = await bounded(timedFetch('/api/state', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nexus-Key': pass },
      cache: 'no-store', body: JSON.stringify(body)
    }));
    if (!response.ok) {
      const error = Object.assign(new Error('NEXUS sync request failed'), { code: String(response.status) });
      if (isAuthError(error)) {
        clearPass();
        lastOk = false;
        writeSession({ rejected: true });
        notify();
        autoKeyPrompt('wrong').catch(() => {});
      }
      throw error;
    }
    const result = await response.json();
    lastOk = true;
    if (readSession().rejected) writeSession({ rejected: false });
    return result.data;
  }
  function enqueue(key, data, extra) {
    const entry = Object.assign({ key, data, queuedAt: Date.now(), id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) }, extra || {});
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
    if (data === null) return remove(key);
    // Stamp list items and tombstone the ones this write removed. The item log
    // is queued before the value so no device can merge the value without it.
    const prepared = prepareItems(key, read(key, null), data);
    // Writing after a delete revives the key, so drop the tombstone before the
    // value is queued and other devices stop treating the key as deleted.
    const revived = clearTombstone(key);
    markWritten(key);
    const local = write(key, prepared.data);
    revisions.set(key, (revisions.get(key) || 0) + 1);
    if (prepared.changed) enqueue(ITEM_TOMB_KEY, itemTombstones());
    const entry = enqueue(key, JSON.parse(JSON.stringify(prepared.data)));
    if (revived) enqueue(TOMB_KEY, tombstones());
    return flushQueue().then(ok => ({ ok: ok && !queue().some(e => e.id === entry.id), local, queued: queue().some(e => e.key === key), error: ok ? null : new Error('Remote save pending') }));
  }
  // Deleting a key is a synced operation: the local copy and its pending writes
  // are dropped, the cloud row is cleared (p_data null), and a tombstone tells
  // every other device to delete its copy rather than resurrect it.
  function isRemovable(key) {
    return typeof key === 'string' && key.length > 0 && [QUEUE_KEY, PASS_KEY, TOMB_KEY, WRITE_KEY, BACKFILL_KEY, ITEM_TOMB_KEY].indexOf(key) === -1;
  }
  function remove(key) {
    if (!isRemovable(key)) throw new Error('Unsupported sync key');
    const at = Date.now();
    try { localStorage.removeItem(key); } catch (error) {
      console.warn('[NEXUS sync] local delete failed', error);
      return Promise.resolve({ ok: false, local: false, queued: false, error: new Error('Local delete failed') });
    }
    revisions.set(key, (revisions.get(key) || 0) + 1);
    // A whole-key delete supersedes its item tombstones; keeping them would
    // hide rows restored later from a backup.
    if (isMap(itemTombstones()[key])) { delete itemTombstones()[key]; enqueue(ITEM_TOMB_KEY, itemTombstones()); }
    setTombstone(key, at);
    write(QUEUE_KEY, queue().filter(entry => entry.key !== key));
    const entry = enqueue(key, null, { deleted: true });
    enqueue(TOMB_KEY, tombstones());
    notify();
    return flushQueue().then(ok => ({
      ok: ok && !queue().some(item => item.id === entry.id),
      local: true,
      queued: queue().some(item => item.key === key || item.key === TOMB_KEY),
      error: ok ? null : new Error('Remote delete pending')
    }));
  }
  // Queue the entire restore synchronously before allowing hydration or a reload.
  // A null value means "deleted": it removes the local copy and syncs the
  // deletion instead of writing an empty placeholder that other devices keep.
  function restore(entries, localEntries = {}) {
    const keys = Object.keys(entries);
    const localKeys = Object.keys(localEntries);
    if (!keys.every(isDataKey) || !localKeys.every(key => key === 'nexus-theme' || key === 'nexus_theme' || /^journal:entry:\d{4}-\d{2}-\d{2}$/.test(key))) throw new Error('Unsupported restore key');
    const at = Date.now();
    const removals = keys.filter(key => entries[key] == null);
    const writes = keys.filter(key => entries[key] != null);
    const before = new Map(keys.concat(localKeys, [TOMB_KEY, WRITE_KEY]).map(key => [key, localStorage.getItem(key)]));
    const storedWritten = read(WRITE_KEY, {});
    const writtenNext = storedWritten && typeof storedWritten === 'object' && !Array.isArray(storedWritten) ? Object.assign({}, storedWritten) : {};
    writes.forEach(key => { writtenNext[key] = at; });
    const tomb = Object.assign({}, tombstones());
    removals.forEach(key => { tomb[key] = at; });
    writes.forEach(key => { delete tomb[key]; });
    // Restored values are authoritative: old item tombstones must not hide them.
    const itemTomb = itemTombstones();
    let itemsChanged = false;
    keys.forEach(key => { if (isMap(itemTomb[key])) { delete itemTomb[key]; itemsChanged = true; } });
    const stamp = at.toString(36) + '-' + Math.random().toString(36).slice(2);
    const additions = writes.map((key, index) => ({ key, data: entries[key], queuedAt: at, id: stamp + '-' + index }));
    const deletions = removals.map((key, index) => ({ key, data: null, deleted: true, queuedAt: at, id: stamp + '-d' + index }));
    try {
      for (const key of writes) localStorage.setItem(key, JSON.stringify(entries[key]));
      for (const key of removals) localStorage.removeItem(key);
      for (const key of localKeys) localStorage.setItem(key, localEntries[key]);
      if (keys.length) {
        tombCache = tomb;
        localStorage.setItem(TOMB_KEY, JSON.stringify(tomb));
        localStorage.setItem(WRITE_KEY, JSON.stringify(writtenNext));
        const replacements = new Set(keys.concat([TOMB_KEY]));
        const tail = { key: TOMB_KEY, data: tomb, queuedAt: at, id: stamp + '-t' };
        localStorage.setItem(ITEM_TOMB_KEY, JSON.stringify(itemTomb));
        if (itemsChanged) replacements.add(ITEM_TOMB_KEY);
        const itemTail = itemsChanged ? [{ key: ITEM_TOMB_KEY, data: itemTomb, queuedAt: at, id: stamp + '-it' }] : [];
        localStorage.setItem(QUEUE_KEY, JSON.stringify(queue().filter(entry => !replacements.has(entry.key)).concat(additions, deletions, [tail], itemTail)));
      }
    } catch (error) {
      tombCache = null;
      itemCache = null;
      try {
        for (const [key, value] of before) {
          if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value);
        }
      } catch (rollbackError) {
        throw new Error('Restore failed and local rollback was incomplete; check browser storage.');
      }
      throw new Error('Restore failed: browser storage could not save the data and sync queue.');
    }
    keys.forEach(key => revisions.set(key, (revisions.get(key) || 0) + 1));
    notify();
    const ids = new Set(additions.concat(deletions).map(item => item.id));
    const remaining = () => queue().filter(entry => ids.has(entry.id)).length;
    if (!keys.length) return Promise.resolve({ queued: 0 });
    return flushQueue().then(async ok => {
      // A flush already in flight may have captured an older snapshot.
      if (ok && remaining()) await flushQueue();
      return { queued: remaining() };
    });
  }
  function load(key) {
    const revision = revisions.get(key) || 0;
    const pending = loads.get(key);
    if (pending && pending.revision === revision) return pending.promise;
    const promise = loadRemote(key).finally(() => { if (loads.get(key)?.promise === promise) loads.delete(key); });
    loads.set(key, { revision, promise });
    return promise;
  }
  // Reads the local mirror with item tombstones already applied, so callers can
  // never resurrect a row that another device deleted.
  function localValue(key) { return applyItemTombstones(key, read(key, null)).value; }
  async function loadRemote(key) {
    await backfillPromise;
    const revision = revisions.get(key) || 0;
    await refreshTombstones();
    await pullItemTombstones();
    const deletedAt = tombstoneAt(key);
    if (deletedAt) {
      applyTombstone(key, deletedAt);
      // Still tombstoned after applying means no newer local edit exists.
      if (tombstoneAt(key)) return { data: null, source: 'remote', deleted: true, error: null };
    }
    if (!online() || !getPass() || queue().some(e => e.key === key)) return { data: localValue(key), source: 'local', error: null };
    inflight++; notify();
    try {
      const rows = await rpc('get_state', { p_key: key });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (revision !== (revisions.get(key) || 0) || queue().some(e => e.key === key)) return { data: localValue(key), source: 'local', error: null };
      if (row && row.data != null) {
        const visible = applyItemTombstones(key, row.data).value;
        write(key, visible);
        return { data: visible, source: 'remote', error: null };
      }
      return { data: localValue(key), source: 'local', error: null };
    } catch (error) {
      if (!isAuthError(error)) lastOk = false;
      if (getPass()) console.warn('[NEXUS sync] load failed; using local copy', error);
      return { data: localValue(key), source: 'local', error };
    }
    finally { inflight--; notify(); }
  }
  async function hydrate(key, merge) {
    // Hydration merges two copies, so a stale delete log would resurrect a row.
    // Refresh it first; the per-load TTL is too coarse for an explicit hydrate.
    await pullItemTombstones(true);
    // Snapshot before load updates the mirror, with tombstones applied so a
    // union merge cannot put a deleted item back.
    const local = applyItemTombstones(key, read(key, null)).value;
    const revision = revisions.get(key) || 0;
    const result = await load(key);
    if (revision !== (revisions.get(key) || 0)) return localValue(key);
    // A local/queued result must never be passed to a remote-wins merger.
    if (result.source !== 'remote') return result.data;
    // A deleted key has no data to merge; merging would resurrect it.
    if (result.deleted) return null;
    let merged = typeof merge === 'function' ? merge(result.data, local) : result.data;
    if (merged != null && typeof merged === 'object') merged = applyItemTombstones(key, merged).value;
    if (merged != null && JSON.stringify(merged) !== JSON.stringify(result.data)) await save(key, merged);
    return merged;
  }
  // Insert-only backfill: an existing remote row always wins, even if a second
  // device inserts it between discovery and this request.
  const BACKFILL_KEY = 'nexus_backfill_v1';
  const fixedKeys = new Set(['ibrahim_gym_v1','ibrahim_gym_done','gym_pr_v1','gym_measurements_v1','gym_schedule_v1','ibrahim_stretch_v1','grind_log_v1','cali_skills_v1','long_goals_v1','day_window_v1','wellness:habits','wellness:sleep','wellness:recovery','wellness:dreams','wellness:journal','facescan_last_scan','facescan_history_v1','nexus_item_deletions_v1']);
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
      await refreshTombstones(true);
      await pullItemTombstones(true);
      for(const row of legacyRows) {
        if (revisions.has(row.key) || queue().some(entry => entry.key === row.key)) continue;
        if (tombstoneAt(row.key)) continue; // deleted elsewhere; never resurrect it
        const rows = await rpc('get_state', { p_key: row.key });
        const existing = Array.isArray(rows) ? rows[0] : rows;
        if ((existing && existing.data != null) || revisions.has(row.key) || queue().some(entry => entry.key === row.key)) continue;
        await rpc('set_state', { p_key: row.key, p_data: row.data, p_insert_only: true });
      }
      write(BACKFILL_KEY,{completedAt:new Date().toISOString()});return true;
    } catch(error) { if(!getPass()) return false; lastOk=false; console.warn('[NEXUS sync] backfill will retry',error); return false; }
    finally {inflight--;notify();}
  }
  const backfillPromise=serialize(backfill);
  window.addEventListener('online',()=>serialize(backfill));

  window.NexusSync = {
    save, remove, restore, isDataKey, isQueued: key => queue().some(entry => entry.key === key), load, hydrate, flush: flushQueue, getStatus: status, isOnline: online, syncDeletions: () => refreshTombstones(true),
    getPassphrase: getPass, setPassphrase, getKeyState, requestPassphrase, ensureKey: ensurePass,
    // Item-level tombstones: id/updatedAt stamping, visibility, GC and sync.
    items: {
      TTL: ITEM_TOMB_TTL,
      idOf: value => itemId(value),
      tombstones: () => itemTombstones(),
      isDeleted: (key, id) => { const map = itemTombstones()[key]; return !!(isMap(map) && map[id]); },
      isDeletedAnywhere: id => Object.keys(itemTombstones()).some(key => isMap(itemTombstones()[key]) && !!itemTombstones()[key][id]),
      apply: (key, value) => applyItemTombstones(key, value).value,
      sync: () => pullItemTombstones(true),
      collect: now => collectItems(now || Date.now())
    },
    _rpc: rpc,
    _dropQueued: key => { write(QUEUE_KEY, queue().filter(e => e.key !== key)); notify(); },
    onStatusChange: fn => { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  };
  window.addEventListener('online', () => { lastOk = null; tombCheckedAt = 0; itemCheckedAt = 0; refreshTombstones(); pullItemTombstones(); flushQueue(); });
  window.addEventListener('focus', () => { tombCheckedAt = 0; itemCheckedAt = 0; refreshTombstones(); pullItemTombstones(); });
  // Mobile browsers may return to a tab without a focus event.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tombCheckedAt = 0; itemCheckedAt = 0; refreshTombstones(); pullItemTombstones(); } });
  window.addEventListener('offline', notify);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => flushQueue(), { once: true });
  else setTimeout(flushQueue, 0);
})();
