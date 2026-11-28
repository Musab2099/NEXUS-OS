import { resolveStorage } from './brain-storage.js';

export const SYNC_DEFAULTS = {
  storageKey: 'nexus.brain.sync.v1',
  pushBatch: 200,
  deleteBatch: 50,
  pullPage: 500,
  pullOverlap: 100,
  debounceMs: 1500,
  backoffBaseMs: 2000,
  backoffMaxMs: 300000,
  maxIsolated: 5,
  maxRerun: 5
};

export function classifyError(err) {
  if (err && err.kind) return err.kind;
  const status = Number(err && err.status);
  const code = String((err && err.code) || '');
  const message = String((err && err.message) || '');
  if (status === 0 || /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(message)) return 'offline';
  if (status === 404 || ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(code)) return 'schema';
  if (status === 401 || status === 403 || /^PGRST30\d$/.test(code) || code === '42501' || /jwt/i.test(message)) return 'auth';
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  if ((status >= 400 && status < 500) || /^(22|23)/.test(code)) return 'permanent';
  return 'transient';
}

function defaultIsOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function defaultSchedule(fn, ms) {
  const id = setTimeout(fn, ms);
  if (id && typeof id.unref === 'function') id.unref();
  return () => clearTimeout(id);
}

function emptySyncState() {
  return { v: 1, userId: null, initialized: false, cursor: 0, rev: 0, queue: {}, rejected: {}, lastSyncAt: null };
}

function loadSyncState(storage, key, now) {
  let raw = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return emptySyncState();
  }
  if (raw === null || raw === undefined) return emptySyncState();
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TypeError('not an object');
    const ss = emptySyncState();
    ss.userId = typeof parsed.userId === 'string' ? parsed.userId : null;
    ss.initialized = parsed.initialized === true;
    ss.cursor = Number.isFinite(parsed.cursor) && parsed.cursor >= 0 ? parsed.cursor : 0;
    ss.rev = Number.isInteger(parsed.rev) && parsed.rev >= 0 ? parsed.rev : 0;
    ss.lastSyncAt = typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null;
    for (const [id, q] of Object.entries(parsed.queue || {})) {
      if (q && (q.op === 'put' || q.op === 'del')) ss.queue[id] = { op: q.op, rev: Number.isInteger(q.rev) ? q.rev : 0 };
    }
    for (const [id, r] of Object.entries(parsed.rejected || {})) {
      if (r && typeof r === 'object') ss.rejected[id] = { message: String(r.message || ''), at: String(r.at || '') };
    }
    return ss;
  } catch {
    try {
      storage.setItem(`${key}.corrupt.${now()}`, raw);
    } catch {}
    return emptySyncState();
  }
}

export function createBrainSync(options = {}) {
  const { store, transport } = options;
  if (!store || !transport) throw new TypeError('createBrainSync needs a store and a transport');

  const cfg = { ...SYNC_DEFAULTS, ...(options.config || {}) };
  const storage = options.storage || resolveStorage();
  const now = options.now || Date.now;
  const schedule = options.schedule || defaultSchedule;
  const isOnline = options.isOnline || defaultIsOnline;
  const random = options.random || Math.random;

  const ss = loadSyncState(storage, cfg.storageKey, now);
  const statusListeners = new Set();
  let status = 'idle';
  let lastError = null;
  let attempts = 0;
  let running = null;
  let dirty = false;
  let timerCancel = null;
  let nextRunAt = null;
  let started = false;
  let onlineHandler = null;
  let offlineHandler = null;
  let visibilityHandler = null;
  let authOff = null;

  function persist() {
    try {
      storage.setItem(cfg.storageKey, JSON.stringify(ss));
    } catch {}
  }

  function getStatus() {
    return {
      state: status,
      pending: Object.keys(ss.queue).length,
      rejected: Object.keys(ss.rejected).length,
      lastSyncAt: ss.lastSyncAt,
      lastError: lastError ? { ...lastError } : null,
      nextRetryAt: attempts > 0 && nextRunAt ? new Date(nextRunAt).toISOString() : null,
      userId: ss.userId
    };
  }

  function emitStatus() {
    const snapshot = getStatus();
    for (const fn of [...statusListeners]) {
      try {
        fn(snapshot);
      } catch (e) {
        console.error('[brain-sync] status listener threw:', e);
      }
    }
  }

  function setStatus(next) {
    status = next;
    emitStatus();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe expects a function');
    statusListeners.add(fn);
    return () => { statusListeners.delete(fn); };
  }

  function enqueue(id, op) {
    ss.rev += 1;
    ss.queue[id] = { op, rev: ss.rev };
  }

  function enqueueAllLocal() {
    for (const e of store.getEvents()) {
      if (!ss.queue[e.id]) enqueue(e.id, 'put');
    }
    ss.initialized = true;
  }

  function armTimer(ms) {
    if (timerCancel) timerCancel();
    nextRunAt = now() + ms;
    timerCancel = schedule(() => {
      timerCancel = null;
      nextRunAt = null;
      sync();
    }, ms);
  }

  function clearTimer() {
    if (timerCancel) timerCancel();
    timerCancel = null;
    nextRunAt = null;
  }

  function requestSync() {
    if (attempts > 0 && nextRunAt) return;
    armTimer(cfg.debounceMs);
  }

  function schemaError(message) {
    const err = new Error(message);
    err.kind = 'schema';
    return err;
  }

  async function pushBatch(userId, items, ctx) {
    try {
      await transport.pushEvents(userId, items.map((i) => i.ev));
    } catch (e) {
      if (classifyError(e) !== 'permanent') throw e;
      if (items.length > 1) {
        const mid = items.length >> 1;
        await pushBatch(userId, items.slice(0, mid), ctx);
        await pushBatch(userId, items.slice(mid), ctx);
        return;
      }
      ctx.rejected.push({ item: items[0], error: e });
      if (ctx.rejected.length >= cfg.maxIsolated && ctx.acked === 0) {
        ctx.systemic = true;
        throw schemaError(`server rejected ${ctx.rejected.length} events and accepted none (${e.message}); not isolating further`);
      }
      return;
    }
    for (const it of items) {
      if (ss.queue[it.id] === it.q) delete ss.queue[it.id];
    }
    ctx.acked += items.length;
    ctx.counters.pushed += items.length;
    persist();
    emitStatus();
  }

  async function pushPuts(userId, counters) {
    const byId = new Map(store.getEvents().map((e) => [e.id, e]));
    const items = [];
    for (const [id, q] of Object.entries(ss.queue)) {
      if (q.op !== 'put') continue;
      const ev = byId.get(id);
      if (!ev) {
        delete ss.queue[id];
        continue;
      }
      items.push({ id, q, ev });
    }
    if (!items.length) {
      persist();
      return;
    }
    const ctx = { rejected: [], systemic: false, acked: 0, counters };
    try {
      for (let i = 0; i < items.length; i += cfg.pushBatch) {
        await pushBatch(userId, items.slice(i, i + cfg.pushBatch), ctx);
      }
    } finally {
      if (!ctx.systemic) {
        for (const { item, error } of ctx.rejected) {
          if (ss.queue[item.id] === item.q) delete ss.queue[item.id];
          ss.rejected[item.id] = { message: error.message, at: new Date(now()).toISOString() };
        }
      }
      persist();
      emitStatus();
    }
  }

  async function pushDels(userId) {
    const items = Object.entries(ss.queue).filter(([, q]) => q.op === 'del').map(([id, q]) => ({ id, q }));
    for (let i = 0; i < items.length; i += cfg.deleteBatch) {
      const batch = items.slice(i, i + cfg.deleteBatch);
      let permanent = null;
      try {
        await transport.pushDeletes(userId, batch.map((b) => b.id));
      } catch (e) {
        if (classifyError(e) !== 'permanent') throw e;
        permanent = e;
      }
      for (const it of batch) {
        if (ss.queue[it.id] !== it.q) continue;
        delete ss.queue[it.id];
        if (permanent) ss.rejected[it.id] = { message: permanent.message, at: new Date(now()).toISOString() };
      }
      persist();
      emitStatus();
    }
  }

  async function pull(userId, counters) {
    let since = Math.max(0, ss.cursor - cfg.pullOverlap);
    for (;;) {
      const rows = await transport.pullEvents(userId, since, cfg.pullPage);
      if (!rows.length) break;
      let maxSeq = since;
      const events = [];
      const deletedIds = [];
      for (const r of rows) {
        const seq = Number(r && r.seq);
        if (!r || typeof r.id !== 'string' || !Number.isFinite(seq)) {
          throw schemaError('pulled row has no id or seq; is the brain_sync migration applied?');
        }
        if (seq > maxSeq) maxSeq = seq;
        const q = ss.queue[r.id];
        if (q && q.op === 'del') continue;
        if (r.deleted_at) deletedIds.push(r.id);
        else events.push(r);
      }
      const merged = store.mergeRemote({ events, deletedIds });
      counters.added += merged.added;
      counters.removed += merged.removed;
      since = maxSeq;
      ss.cursor = Math.max(ss.cursor, maxSeq);
      persist();
      if (rows.length < cfg.pullPage) break;
    }
  }

  async function syncState(userId, counters) {
    const remote = await transport.pullState(userId);
    if (remote) {
      const merged = store.mergeRemote({
        state: { streak: remote.streak, lastCompleted: remote.last_completed === undefined ? null : remote.last_completed, updatedAt: remote.updated_at }
      });
      counters.stateChanged = merged.stateChanged;
    }
    const local = store.getSyncState();
    if (!local.updatedAt) return;
    if (!remote || Date.parse(local.updatedAt) > Date.parse(remote.updated_at)) {
      await transport.pushState(userId, { streak: local.streak, last_completed: local.lastCompleted, updated_at: local.updatedAt });
      counters.statePushed = true;
    }
  }

  function fail(e) {
    const kind = classifyError(e);
    lastError = { kind, message: String((e && e.message) || e), at: new Date(now()).toISOString() };
    attempts += 1;
    const cap = Math.min(cfg.backoffMaxMs, cfg.backoffBaseMs * 2 ** (attempts - 1));
    armTimer(Math.round(cap / 2 + (random() * cap) / 2));
    setStatus(kind === 'offline' ? 'offline' : 'error');
    return { ok: false, reason: kind, error: lastError.message };
  }

  async function run() {
    if (!isOnline()) {
      setStatus('offline');
      return { ok: false, reason: 'offline' };
    }
    try {
      const userId = await transport.getUserId();
      if (!userId) {
        setStatus('signed-out');
        return { ok: false, reason: 'signed-out' };
      }
      if (ss.userId && ss.userId !== userId) {
        lastError = { kind: 'account_changed', message: 'This device has data synced to a different account. Call adoptCurrentAccount() to sync it to the current one.', at: new Date(now()).toISOString() };
        setStatus('error');
        return { ok: false, reason: 'account_changed' };
      }
      if (!ss.userId) {
        ss.userId = userId;
        persist();
      }
      setStatus('syncing');
      const counters = { pushed: 0, added: 0, removed: 0, stateChanged: false, statePushed: false };
      await pushPuts(userId, counters);
      await pushDels(userId);
      await pull(userId, counters);
      await syncState(userId, counters);
      attempts = 0;
      lastError = null;
      ss.lastSyncAt = new Date(now()).toISOString();
      persist();
      setStatus('idle');
      return { ok: true, ...counters };
    } catch (e) {
      return fail(e);
    }
  }

  function sync() {
    if (running) {
      dirty = true;
      return running;
    }
    running = (async () => {
      try {
        let result;
        for (let i = 0; i < cfg.maxRerun; i += 1) {
          dirty = false;
          result = await run();
          if (!dirty || !result.ok) break;
        }
        return result;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function syncNow() {
    attempts = 0;
    clearTimer();
    return sync();
  }

  function whenIdle() {
    return running || Promise.resolve();
  }

  function retryRejected() {
    const known = new Set(store.getEvents().map((e) => e.id));
    for (const id of Object.keys(ss.rejected)) {
      if (known.has(id) && !ss.queue[id]) enqueue(id, 'put');
    }
    ss.rejected = {};
    persist();
    emitStatus();
    requestSync();
  }

  function getRejected() {
    return JSON.parse(JSON.stringify(ss.rejected));
  }

  function adoptCurrentAccount() {
    ss.userId = null;
    ss.cursor = 0;
    ss.queue = {};
    ss.rejected = {};
    ss.initialized = false;
    enqueueAllLocal();
    persist();
    lastError = null;
    return syncNow();
  }

  function start() {
    if (started) return syncNow();
    started = true;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      onlineHandler = () => { syncNow(); };
      offlineHandler = () => { setStatus('offline'); };
      window.addEventListener('online', onlineHandler);
      window.addEventListener('offline', offlineHandler);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      visibilityHandler = () => {
        if (document.visibilityState === 'visible' && attempts === 0) sync();
      };
      document.addEventListener('visibilitychange', visibilityHandler);
    }
    if (typeof transport.onAuthChange === 'function') {
      Promise.resolve(transport.onAuthChange((event) => {
        if (event === 'signed-out') setStatus('signed-out');
        else if (event === 'signed-in') syncNow();
      })).then((off) => {
        if (typeof off !== 'function') return;
        if (started) authOff = off;
        else off();
      }).catch(() => {});
    }
    return syncNow();
  }

  function stop() {
    started = false;
    clearTimer();
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    if (offlineHandler) window.removeEventListener('offline', offlineHandler);
    if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);
    onlineHandler = offlineHandler = visibilityHandler = null;
    if (authOff) {
      try { authOff(); } catch {}
      authOff = null;
    }
  }

  if (!ss.initialized) {
    enqueueAllLocal();
    persist();
  }

  const unsubscribeStore = store.onLocalChange((change) => {
    if (change.type === 'event-added') {
      enqueue(change.event.id, 'put');
    } else if (change.type === 'event-deleted') {
      delete ss.rejected[change.id];
      enqueue(change.id, 'del');
    }
    persist();
    emitStatus();
    requestSync();
  });

  function destroy() {
    stop();
    unsubscribeStore();
    statusListeners.clear();
  }

  return { getStatus, subscribe, sync, syncNow, whenIdle, start, stop, destroy, retryRejected, getRejected, adoptCurrentAccount };
}
