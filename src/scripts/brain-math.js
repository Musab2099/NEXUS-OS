import { REGION_KEYS, DEFAULTS } from './brain-config.js';

const DAY_MS = 86400000;

/**
 * Exponential half-life decay factor for an event aged `ageDays`.
 * Returns 1 at age 0, 0.5 at age === halfLifeDays.
 */
export function decayFactor(ageDays, halfLifeDays = DEFAULTS.halfLifeDays) {
  if (!Number.isFinite(ageDays) || ageDays <= 0) return 1;
  if (!Number.isFinite(halfLifeDays) || halfLifeDays <= 0) return 0;
  return Math.pow(0.5, ageDays / halfLifeDays);
}

/**
 * Hyperbolic soft-cap curve mapping non-negative raw totals into [0, 1).
 * At `raw === k`, returns 0.5.
 */
export function softCap(raw, k = DEFAULTS.softCapK) {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (!Number.isFinite(k) || k <= 0) return 1;
  return raw / (raw + k);
}

/**
 * Sums decayed weights per region at `nowMs`.
 */
export function computeRawTotals(events = [], nowMs = Date.now(), settings = {}) {
  const totals = Object.fromEntries(REGION_KEYS.map((key) => [key, 0]));
  if (!Array.isArray(events) || events.length === 0) return totals;

  const halfLifeDays =
    Number.isFinite(settings.halfLifeDays) && settings.halfLifeDays > 0
      ? settings.halfLifeDays
      : DEFAULTS.halfLifeDays;
  const refMs = Number.isFinite(nowMs) ? nowMs : Date.now();

  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || !REGION_KEYS.includes(ev.region)) continue;
    const weight = Number(ev.weight);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    const createdMs = typeof ev.created_at === 'number' ? ev.created_at : Date.parse(ev.created_at);
    if (!Number.isFinite(createdMs)) continue;
    const ageDays = Math.max(0, refMs - createdMs) / DAY_MS;
    totals[ev.region] += weight * decayFactor(ageDays, halfLifeDays);
  }
  return totals;
}

/**
 * Computes normalized activation levels in [0, 1) for each Brain region.
 */
export function computeRegionLevels(events = [], nowMs = Date.now(), settings = {}) {
  const totals = computeRawTotals(events, nowMs, settings);
  const k =
    Number.isFinite(settings.softCapK) && settings.softCapK > 0
      ? settings.softCapK
      : DEFAULTS.softCapK;
  return Object.fromEntries(REGION_KEYS.map((key) => [key, softCap(totals[key], k)]));
}
