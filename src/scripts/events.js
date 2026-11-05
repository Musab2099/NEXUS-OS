// ============================================================================
// NEXUS events module (src/scripts/events.js)
//
// Shared append-only event log for gym, grind, skills and habits. Shaped
// {id, ts, module, type, value, meta}. Events are persisted locally under
// 'nexus_events_v1' and mirrored to the Supabase get_events/append_events RPCs
// through the NexusSync passphrase-gated path. Pure helpers (normalize,
// eventFromLog, eventFromSession, eventFromHabit, eventFromWorkout) are
// exported for tests and for the derived-values module.
// ============================================================================
(function initNexusEvents() {
  'use strict';
  const LS_KEY = 'nexus_events_v1';
  // The log is append-only but bounded: a very long history must not grow
  // localStorage without limit. Oldest events fall off first.
  const MAX_EVENTS = 5000;
  const MODULES = ['gym', 'grind', 'skills', 'habits'];
  const listeners = new Map(); // event type (or '*') -> Set<handler>
  const VALID_TYPES = {
    gym: ['workout_done', 'workout_bonus', 'session'],
    grind: ['xp', 'workout_bonus', 'habit_bonus'],
    skills: ['session'],
    habits: ['habit_done', 'habit_bonus', 'habit_defined']
  };

  function dateKeyOf(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function randomId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
  }

  function validDate(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value); }

  function normalize(event) {
    if (!event || typeof event !== 'object') return null;
    if (!MODULES.includes(event.module)) return null;
    const types = VALID_TYPES[event.module];
    if (!types || !types.includes(event.type)) return null;
    const ts = event.ts != null ? new Date(event.ts).getTime() : Date.now();
    if (!Number.isFinite(ts)) return null;
    const value = event.value == null ? {} : (typeof event.value === 'object' ? event.value : { raw: event.value });
    const meta = event.meta == null ? {} : (typeof event.meta === 'object' ? event.meta : { raw: event.meta });
    return { id: typeof event.id === 'string' && event.id ? event.id : randomId(), ts, module: event.module, type: event.type, value, meta };
  }

  // One canonical event per source key: (module, type, metaKey, subId) with a
  // deterministic id derived from it, so replays and repeat saves never dup.
  function deterministicId(prefix, parts) {
    let hash = 5381;
    const str = prefix + '|' + parts.join('|');
    const characters = Array.from(str);
    characters.forEach(character => { hash = ((hash * 33) ^ character.codePointAt(0)) >>> 0; });
    return 'e' + hash.toString(36) + '-' + characters.length.toString(36);
  }

  function eventFromLog(log) {
    if (!log || !validDate(log.date) || !Number.isFinite(Number(log.xp)) || Number(log.xp) <= 0) return null;
    const ts = Number(log.ts) > 0 ? Number(log.ts) : new Date(log.date + 'T12:00:00').getTime();
    const isWorkout = log.name === 'Gym Workout' || /^Completed workout/.test(log.name || '');
    const isHabit = /All daily habits/.test(log.name || '');
    const isStretch = /Bedtime Stretch/.test(log.name || '');
    const module = isWorkout ? 'gym' : isHabit ? 'habits' : isStretch ? 'habits' : 'grind';
    const type = isWorkout ? 'workout_bonus' : (isHabit || isStretch) ? 'habit_bonus' : 'xp';
    return normalize({
      id: deterministicId('log', [log.date, String(log.ts), String(log.xp), String(log.name || '')]),
      ts, module, type,
      value: { xp: Math.floor(Number(log.xp)), cat: log.cat || null, name: log.name || null },
      // itemId links the event to its source row so a tombstoned row hides the
      // historical event from derivation instead of counting its XP forever.
      meta: { date: log.date, goalIdx: log.goalIdx, goalUnits: log.goalUnits, itemId: window.NexusSync?.items?.idOf?.(log) || null }
    });
  }

  function eventFromSession(skillKey, session) {
    if (!skillKey || typeof skillKey !== 'string') return null;
    if (!session || !validDate(session.date) || !Number.isFinite(Number(session.value)) || Number(session.value) <= 0) return null;
    const ts = Number(session.ts) > 0 ? Number(session.ts) : new Date(session.date + 'T12:00:00').getTime();
    return normalize({
      id: deterministicId('skill', [skillKey, session.date, String(session.value), String(session.ts || '')]),
      ts, module: 'skills', type: 'session',
      value: { skill: skillKey, value: Number(session.value), unit: session.unit || null, level: session.level ?? null, note: session.note || null },
      meta: { date: session.date }
    });
  }

  function eventFromHabit(habitId, date) {
    if (!habitId || typeof habitId !== 'string' || !validDate(date)) return null;
    const ts = new Date(date + 'T12:00:00').getTime();
    return normalize({
      id: deterministicId('habit', [habitId, date]),
      ts, module: 'habits', type: 'habit_done',
      value: { habitId }, meta: { date }
    });
  }

  function eventFromWorkout(key, data) {
    const date = typeof key === 'string' ? key.replace(/^nexus_workout_/, '') : null;
    if (!validDate(date) || !data || typeof data !== 'object') return null;
    const sessions = Array.isArray(data.sessions) ? data.sessions : [data];
    const events = [];
    sessions.forEach((session, index) => {
      if (!session || typeof session !== 'object') return;
      const done = session.done || (session.finished && Array.isArray(session.log) && session.log.length);
      if (!done) return;
      const ts = Number(session.startTs) > 0 ? Number(session.startTs) : new Date(date + 'T12:00:00').getTime();
      events.push(normalize({
        id: deterministicId('workout', [date, String(session.sessionId || session.source + ':' + (session.dayIndex != null ? session.dayIndex : index))]),
        ts, module: 'gym', type: 'workout_done',
        value: { source: session.source || null, dayIndex: session.dayIndex != null ? session.dayIndex : null, dayName: session.dayName || null },
        meta: { date, sessionIndex: index }
      }));
    });
    return events.filter(Boolean);
  }

  function store() {
    const value = (() => { try { return JSON.parse(localStorage.getItem(LS_KEY)); } catch (_) { return null; } })();
    return value && Array.isArray(value.events) ? value.events : [];
  }

  function persist(events) {
    try { const previous = JSON.parse(localStorage.getItem(LS_KEY)) || {}; localStorage.setItem(LS_KEY, JSON.stringify({ ...previous, events, syncedAt: null })); } catch (error) { console.warn('[NEXUS events] local save failed', error); }
  }

  function dedupe(events) {
    const seen = new Set(); const out = [];
    events.forEach(event => { if (!event || seen.has(event.id)) return; seen.add(event.id); out.push(event); });
    return out;
  }

  function cap(events) {
    return events.length > MAX_EVENTS ? events.slice(events.length - MAX_EVENTS) : events;
  }

  // In-process pub/sub. `on` returns its own unsubscribe; `'*'` receives every
  // event. Handlers never break the append that triggered them.
  function on(type, handler) {
    if (typeof type !== 'string' || !type || typeof handler !== 'function') return () => {};
    if (!listeners.has(type)) listeners.set(type, new Set());
    const group = listeners.get(type);
    group.add(handler);
    return () => { group.delete(handler); if (!group.size) listeners.delete(type); };
  }

  function emit(type, payload) {
    if (typeof type !== 'string' || !type) return;
    for (const key of [type, '*']) {
      const group = listeners.get(key);
      if (!group) continue;
      for (const handler of Array.from(group)) {
        try { handler(payload, type); } catch (error) { console.warn('[NEXUS events] handler failed for ' + type, error); }
      }
    }
  }

  function appendLocal(events) {
    const normalized = (Array.isArray(events) ? events : [events]).map(normalize).filter(Boolean);
    if (!normalized.length) return store();
    const merged = cap(dedupe(store().concat(normalized)));
    persist(merged);
    window.dispatchEvent(new CustomEvent('nexus-events-append', { detail: { count: normalized.length } }));
    normalized.forEach(event => emit(event.type, event));
    emit('append', { count: normalized.length, events: normalized });
    return merged;
  }

  // Pull remote events (passphrase-gated RPC) and merge into the local log.
  function pullRemote() {
    const nx = window.NexusSync;
    if (!nx || !nx.isOnline() || !nx.getPassphrase()) return Promise.resolve(store());
    return nx._rpc('get_events', {}).then(rows => {
      if (!Array.isArray(rows)) return store();
      const remote = rows.map(row => normalize({ id: row.id, ts: row.ts, module: row.module, type: row.type, value: row.value, meta: row.meta })).filter(Boolean);
      const merged = cap(dedupe(store().concat(remote)));
      persist(merged);
      return merged;
    }).catch(error => { console.warn('[NEXUS events] remote pull failed', error); return store(); });
  }

  // Push local events that the remote log has not yet acknowledged.
  function pushRemote() {
    const nx = window.NexusSync;
    if (!nx || !nx.isOnline() || !nx.getPassphrase()) return Promise.resolve(false);
    const acked = (() => { try { const v = JSON.parse(localStorage.getItem(LS_KEY)); return v && Array.isArray(v.acked) ? v.acked : []; } catch (_) { return []; } })();
    const ackedIds = new Set(acked);
    const pending = store().filter(event => !ackedIds.has(event.id));
    if (!pending.length) return Promise.resolve(true);
    return nx._rpc('append_events', { events: pending.map(event => ({ id: event.id, ts: new Date(event.ts).toISOString(), module: event.module, type: event.type, value: event.value, meta: event.meta })) }).then(() => {
      try {
        const raw = JSON.parse(localStorage.getItem(LS_KEY)) || {};
        raw.acked = Array.from(new Set((raw.acked || []).concat(acked, pending.map(event => event.id))));
        localStorage.setItem(LS_KEY, JSON.stringify(raw));
      } catch (_) {}
      return true;
    }).catch(error => { console.warn('[NEXUS events] remote push failed', error); return false; });
  }

  // Items deleted on another device stay out of derivation even though the
  // append-only log keeps their historical events.
  function all() {
    const events = store();
    const items = window.NexusSync && window.NexusSync.items;
    if (!items || typeof items.isDeletedAnywhere !== 'function') return events;
    return events.filter(event => !(event.meta && event.meta.itemId && items.isDeletedAnywhere(event.meta.itemId)));
  }

  window.addEventListener('nexus-events-append', () => { pushRemote(); });
  window.addEventListener('online', () => { pullRemote().then(pushRemote); });
  window.NexusSync?.onStatusChange(status => { if (status === 'synced') pushRemote(); });

  window.NexusEvents = {
    LS_KEY, MODULES, MAX_EVENTS, normalize, eventFromLog, eventFromSession, eventFromHabit,
    eventFromWorkout, appendLocal, all, pullRemote, pushRemote, dateKeyOf, emit, on
  };
})();
