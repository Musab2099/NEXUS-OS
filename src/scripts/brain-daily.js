import { REGION_KEYS } from './brain-config.js';
import { PROMPT_POOLS } from './brain-prompts.js';

const DAY_MS = 86400000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n) => String(n).padStart(2, '0');
const mod = (a, b) => ((a % b) + b) % b;

export function localDateKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseKey(key) {
  const m = typeof key === 'string' ? DATE_ONLY.exec(key) : null;
  if (!m) throw new RangeError(`invalid date key: ${String(key)}`);
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(t).toISOString().slice(0, 10) !== key) throw new RangeError(`invalid date key: ${key}`);
  return t;
}

export function isValidDateKey(key) {
  try {
    parseKey(key);
    return true;
  } catch {
    return false;
  }
}

export function dayNumber(key) {
  return parseKey(key) / DAY_MS;
}

export function dayDiff(fromKey, toKey) {
  return dayNumber(toKey) - dayNumber(fromKey);
}

export function addDays(key, n) {
  return new Date(parseKey(key) + n * DAY_MS).toISOString().slice(0, 10);
}

export function msUntilNextLocalMidnight(nowMs) {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - nowMs;
}

export function getPromptForDate(key) {
  const n = dayNumber(key);
  const region = REGION_KEYS[mod(n, REGION_KEYS.length)];
  const pool = PROMPT_POOLS[region];
  const question = pool[mod(Math.floor(n / REGION_KEYS.length), pool.length)];
  return { date: key, region, question };
}

export function evaluateStreak(meta, today) {
  const last = meta.lastCompleted;
  if (!last || !isValidDateKey(last)) return { streak: 0, completedToday: false, atRisk: false };
  const gap = dayDiff(last, today);
  if (gap === 0 || gap === -1) return { streak: meta.streak, completedToday: true, atRisk: false };
  if (gap === 1) return { streak: meta.streak, completedToday: false, atRisk: meta.streak > 0 };
  return { streak: 0, completedToday: false, atRisk: false };
}

export function applyCompletion(meta, today) {
  const status = evaluateStreak(meta, today);
  if (status.completedToday) {
    return { alreadyCompleted: true, streak: status.streak, lastCompleted: meta.lastCompleted };
  }
  return { alreadyCompleted: false, streak: status.atRisk ? status.streak + 1 : 1, lastCompleted: today };
}

export function isMilestone(streak, goal) {
  return streak > 0 && streak % goal === 0;
}
