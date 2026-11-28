import { REGION_KEYS, SOURCES, DEFAULTS } from './brain-config.js';
import { computeRegionLevels } from './brain-math.js';
import { resolveStorage } from './brain-storage.js';
import { localDateKey, isValidDateKey, getPromptForDate, evaluateStreak, applyCompletion, isMilestone, msUntilNextLocalMidnight } from './brain-daily.js';

export { REGION_META } from './brain-config.js';

const DAY_MS = 86400000;
const PULSE_ALL = 'all';
const MIDNIGHT_BUFFER_MS = 1000;

function makeId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

function defaultSchedule(fn, ms) {
  const id = setTimeout(fn, ms);
  if (id && typeof id.unref === 'function') id.unref();
  return () => clearTimeout(id);
}

function isWindowStorage(storage) {
  try {
    return typeof window !== 'undefined' && typeof window.addEventListener === 'function' && storage === window.localStorage;
  } catch {
    return false;
  }
}

function normalizeEvent(input, ctx) {
  if (!input || typeof input !== 'object') throw new TypeError('event must be an object');

  const { region } = input;
  if (!REGION_KEYS.includes(region)) throw new RangeError(`unknown region: ${String(region)}`);

  const rawWeight = input.weight === undefined ? 1 : Number(input.weight);
  if (!Number.isFinite(rawWeight)) throw new RangeError('weight must be a finite number');
  const rounded = Math.round(rawWeight);
  if (rounded < 1) throw new RangeError('weight must be at least 1');
  const weight = Math.min(rounded, ctx.maxWeight);

  const note = typeof input.note === 'string' ? input.note.trim().slice(0, ctx.maxNoteLength) : '';

  const source = input.source === undefined ? 'manual' : input.source;
  if (!SOURCES.includes(source)) throw new RangeError(`unknown source: ${String(source)}`);

  let createdMs = ctx.nowMs;
  if (input.created_at !== undefined) {
    createdMs = typeof input.created_at === 'number' ? input.created_at : Date.parse(input.created_at);
    if (!Number.isFinite(createdMs)) throw new RangeError('created_at is not a valid date');
    if (createdMs > ctx.nowMs + DAY_MS) throw new RangeError('created_at is in the future');
  }

  const id = input.id === undefined ? ctx.makeId() : input.id;
  if (typeof id !== 'string' || id === '') throw new TypeError('id must be a non-empty string');

  return { id, region, note, weight, source, created_at: new Date(createdMs).toISOString() };
}

export function createBrainStore(options = {}) {
  const cfg = { ...DEFAULTS, ...(options.config || {}) };
  const storage = options.storage || resolveStorage();
  const clock = options.now || Date.now;
  const idFactory = options.makeId || makeId;
  const subscribers = new Set();
  const pulseListeners = new Set();
  const localChangeListeners = new Set();
  let lastError = null;
  let storageListener = null;
  let cancelMidnightTimer = null;
  const autoRefresh = options.autoRefresh !== undefined ? options.autoRefresh : typeof window !== 'undefined';
  const schedule = options.schedule || defaultSchedule;

  const ctx = () => ({
    nowMs: clock(),
    makeId: idFactory,
    maxWeight: cfg.maxWeight,
    maxNoteLength: cfg.maxNoteLength
  });

  const emptyData = () => ({
    events: [],
    meta: { selected: null, streak: 0, lastCompleted: null, updatedAt: null },
    settings: { halfLifeDays: cfg.halfLifeDays, softCapK: cfg.softCapK }
  });

  function backupCorrupt(raw) {
    try {
      storage.setItem(`${cfg.storageKey}.corrupt.${clock()}`, raw);
    } catch (e) {
      lastError = e;
    }
  }

  function load() {
    let raw;
    try {
      raw = storage.getItem(cfg.storageKey);
    } catch (e) {
      lastError = e;
      return emptyData();
    }
    if (raw === null || raw === undefined) return emptyData();

    let parsed;
    try {
      parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new TypeError('stored brain data is not an object');
      }
    } catch (e) {
      backupCorrupt(raw);
      lastError = e;
      return emptyData();
    }

    const data = emptyData();
    const seen = new Map();
    const stored = Array.isArray(parsed.events) ? parsed.events : [];
    const nowMs = clock();

    for (const item of stored) {
      if (!item || typeof item.id !== 'string' || item.id === '' || !Number.isFinite(Date.parse(item.created_at))) continue;
      try {
        const ev = normalizeEvent(item, { nowMs: Math.max(nowMs, Date.parse(item.created_at)), makeId: idFactory, maxWeight: cfg.maxWeight, maxNoteLength: cfg.maxNoteLength });
        if (!seen.has(ev.id)) seen.set(ev.id, ev);
      } catch {}
    }
    data.events = [...seen.values()];

    const meta = parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
    data.meta.selected = REGION_KEYS.includes(meta.selected) ? meta.selected : null;
    data.meta.streak = Number.isInteger(meta.streak) && meta.streak >= 0 ? meta.streak : 0;
    data.meta.lastCompleted = isValidDateKey(meta.lastCompleted) ? meta.lastCompleted : null;
    data.meta.updatedAt = typeof meta.updatedAt === 'string' && Number.isFinite(Date.parse(meta.updatedAt)) ? meta.updatedAt : null;

    const settings = parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {};
    const half = settings.halfLifeDays;
    if (Number.isFinite(half) && half >= cfg.minHalfLifeDays && half <= cfg.maxHalfLifeDays) {
      data.settings.halfLifeDays = half;
    }
    return data;
  }

  let data = load();

  function persist() {
    try {
      storage.setItem(cfg.storageKey, JSON.stringify(data));
      lastError = null;
      return true;
    } catch (e) {
      lastError = e;
      return false;
    }
  }

  function getDailyPrompt() {
    const today = localDateKey(clock());
    return { ...getPromptForDate(today), completed: evaluateStreak(data.meta, today).completedToday };
  }

  function getStreakInfo() {
    const status = evaluateStreak(data.meta, localDateKey(clock()));
    const goal = cfg.streakGoal;
    const progress = status.streak > 0 && status.streak % goal === 0 ? goal : status.streak % goal;
    return {
      streak: status.streak,
      goal,
      progress,
      lastCompleted: data.meta.lastCompleted,
      completedToday: status.completedToday,
      atRisk: status.atRisk
    };
  }

  function getState() {
    const nowMs = clock();
    const today = localDateKey(nowMs);
    const status = evaluateStreak(data.meta, today);
    return {
      regions: computeRegionLevels(data.events, nowMs, data.settings),
      selected: data.meta.selected,
      streak: status.streak,
      todayPrompt: { ...getPromptForDate(today), completed: status.completedToday }
    };
  }

  function notify() {
    const state = getState();
    for (const fn of [...subscribers]) {
      try {
        fn(state);
      } catch (e) {
        console.error('[brain] subscriber threw:', e);
      }
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe expects a function');
    subscribers.add(fn);
    return () => { subscribers.delete(fn); };
  }

  function on(name, fn) {
    if (name !== 'pulse') throw new RangeError(`unknown event: ${String(name)}`);
    if (typeof fn !== 'function') throw new TypeError('on expects a function');
    pulseListeners.add(fn);
    return () => { pulseListeners.delete(fn); };
  }

  function onLocalChange(fn) {
    if (typeof fn !== 'function') throw new TypeError('onLocalChange expects a function');
    localChangeListeners.add(fn);
    return () => { localChangeListeners.delete(fn); };
  }

  function emitLocal(change) {
    for (const fn of [...localChangeListeners]) {
      try {
        fn(change);
      } catch (e) {
        console.error('[brain] local change listener threw:', e);
      }
    }
  }

  function pulse(region = PULSE_ALL, strength = 1) {
    if (region !== PULSE_ALL && !REGION_KEYS.includes(region)) throw new RangeError(`unknown region: ${String(region)}`);
    const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1;
    for (const fn of [...pulseListeners]) {
      try {
        fn({ region, strength: s });
      } catch (e) {
        console.error('[brain] pulse listener threw:', e);
      }
    }
  }

  function select(regionKey) {
    if (regionKey !== null && !REGION_KEYS.includes(regionKey)) throw new RangeError(`unknown region: ${String(regionKey)}`);
    if (data.meta.selected === regionKey) return;
    data.meta.selected = regionKey;
    persist();
    notify();
  }

  async function logEvent(input) {
    const event = normalizeEvent(input, ctx());
    const existing = data.events.find((e) => e.id === event.id);
    if (existing) return { ...existing };
    data.events.push(event);
    persist();
    notify();
    emitLocal({ type: 'event-added', event: { ...event } });
    pulse(event.region, event.weight / cfg.maxWeight);
    return { ...event };
  }

  async function completePrompt(input = {}) {
    const nowMs = clock();
    const today = localDateKey(nowMs);
    const result = applyCompletion(data.meta, today);
    if (result.alreadyCompleted) {
      return { event: null, streak: result.streak, alreadyCompleted: true, milestone: false };
    }

    const prompt = getPromptForDate(today);
    const note = typeof input.note === 'string' && input.note.trim() !== '' ? input.note : `Daily: ${prompt.question}`;
    const event = normalizeEvent({
      region: prompt.region,
      note,
      weight: input.weight === undefined ? cfg.promptWeight : input.weight,
      source: 'manual'
    }, ctx());

    data.events.push(event);
    data.meta.streak = result.streak;
    data.meta.lastCompleted = result.lastCompleted;
    data.meta.updatedAt = new Date(nowMs).toISOString();
    persist();
    notify();
    emitLocal({ type: 'event-added', event: { ...event } });
    emitLocal({ type: 'state-changed' });

    pulse(event.region, event.weight / cfg.maxWeight);
    const milestone = isMilestone(result.streak, cfg.streakGoal);
    if (milestone) pulse(PULSE_ALL, 1);

    return { event: { ...event }, streak: result.streak, alreadyCompleted: false, milestone };
  }

  async function ingestEvent(region, weight, note, source = 'module') {
    try {
      return await logEvent({ region, weight, note, source });
    } catch (e) {
      console.warn('[brain] ingestEvent rejected:', e.message);
      return null;
    }
  }

  function getEvents({ region, limit } = {}) {
    let list = data.events;
    if (region !== undefined) list = list.filter((e) => e.region === region);
    list = [...list].sort((a, b) => {
      const diff = Date.parse(b.created_at) - Date.parse(a.created_at);
      return diff !== 0 ? diff : (a.id < b.id ? -1 : 1);
    });
    if (Number.isInteger(limit) && limit >= 0) list = list.slice(0, limit);
    return list.map((e) => ({ ...e }));
  }

  function getCounts() {
    const counts = Object.fromEntries(REGION_KEYS.map((key) => [key, 0]));
    for (const e of data.events) counts[e.region] += 1;
    return counts;
  }

  function deleteEvent(id) {
    const idx = data.events.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    data.events.splice(idx, 1);
    persist();
    notify();
    emitLocal({ type: 'event-deleted', id });
    return true;
  }

  function getSyncState() {
    const { streak, lastCompleted, updatedAt } = data.meta;
    return { streak, lastCompleted, updatedAt };
  }

  function mergeRemote({ events = [], deletedIds = [], state = null } = {}) {
    const nowMs = clock();
    const ids = new Set(data.events.map((e) => e.id));
    let added = 0;
    let removed = 0;
    let stateChanged = false;

    for (const raw of events) {
      if (!raw || typeof raw.id !== 'string' || ids.has(raw.id)) continue;
      const createdMs = Date.parse(raw.created_at);
      if (!Number.isFinite(createdMs)) continue;
      try {
        const ev = normalizeEvent(raw, { nowMs: Math.max(nowMs, createdMs), makeId: idFactory, maxWeight: cfg.maxWeight, maxNoteLength: cfg.maxNoteLength });
        data.events.push(ev);
        ids.add(ev.id);
        added += 1;
      } catch {}
    }

    if (deletedIds.length) {
      const gone = new Set(deletedIds);
      const before = data.events.length;
      data.events = data.events.filter((e) => !gone.has(e.id));
      removed = before - data.events.length;
    }

    if (state && typeof state === 'object') {
      const remoteAt = Date.parse(state.updatedAt);
      const localAt = data.meta.updatedAt ? Date.parse(data.meta.updatedAt) : -Infinity;
      const lastOk = state.lastCompleted === null || isValidDateKey(state.lastCompleted);
      if (Number.isFinite(remoteAt) && Number.isInteger(state.streak) && state.streak >= 0 && lastOk && remoteAt > localAt) {
        data.meta.streak = state.streak;
        data.meta.lastCompleted = state.lastCompleted;
        data.meta.updatedAt = new Date(remoteAt).toISOString();
        stateChanged = true;
      }
    }

    if (added || removed || stateChanged) {
      persist();
      notify();
    }
    return { added, removed, stateChanged };
  }

  function getSettings() {
    return { ...data.settings };
  }

  function setHalfLife(days) {
    if (!Number.isFinite(days) || days < cfg.minHalfLifeDays || days > cfg.maxHalfLifeDays) {
      throw new RangeError(`halfLifeDays must be between ${cfg.minHalfLifeDays} and ${cfg.maxHalfLifeDays}`);
    }
    data.settings.halfLifeDays = days;
    persist();
    notify();
  }

  function refresh() {
    notify();
  }

  function reload() {
    data = load();
    notify();
  }

  function destroy() {
    if (cancelMidnightTimer) {
      cancelMidnightTimer();
      cancelMidnightTimer = null;
    }
    if (storageListener) {
      try { window.removeEventListener('storage', storageListener); } catch {}
      storageListener = null;
    }
    subscribers.clear();
    pulseListeners.clear();
    localChangeListeners.clear();
  }

  function scheduleMidnightRefresh() {
    if (cancelMidnightTimer) cancelMidnightTimer();
    cancelMidnightTimer = schedule(() => {
      notify();
      scheduleMidnightRefresh();
    }, msUntilNextLocalMidnight(clock()) + MIDNIGHT_BUFFER_MS);
  }

  if (autoRefresh) scheduleMidnightRefresh();

  if (options.watchExternal !== false && isWindowStorage(storage)) {
    storageListener = (e) => {
      if (e.key === null || e.key === cfg.storageKey) reload();
    };
    window.addEventListener('storage', storageListener);
  }

  return {
    getState,
    subscribe,
    select,
    on,
    pulse,
    logEvent,
    ingestEvent,
    getDailyPrompt,
    getStreakInfo,
    completePrompt,
    getEvents,
    getCounts,
    deleteEvent,
    onLocalChange,
    getSyncState,
    mergeRemote,
    getSettings,
    setHalfLife,
    refresh,
    reload,
    destroy,
    get lastError() { return lastError; }
  };
}

export const brainStore = createBrainStore();
