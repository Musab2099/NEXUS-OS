// ============================================================================
// NEXUS derived values (src/scripts/nexus-stats.js)
//
// Single source of truth for OVR, rank, tier, XP, attribute scores, streaks
// and muscle-set ranks. Pure functions read from the NEXUS event log shape
// ({id, ts, module, type, value, meta}) with no DOM and no sync calls.
// Formula stays aligned with the legacy progression.js rules; Phase 3 UI,
// grind-log and dashboard must all read numbers from here.
// ============================================================================

const NexusStats = (function initNexusStats() {
  'use strict';

  const TIERS = ['Opal', 'Quartz', 'Amethyst', 'Sapphire', 'Diamond'];
  const SUBS = ['III', 'II', 'I'];
  const XP_PER_RANK = 500;
  const RANKS = TIERS.flatMap((tier, i) => SUBS.map((sub, j) => ({ name: tier + ' ' + sub, tier: i, min: (i * 3 + j) * XP_PER_RANK })));
  const MAX_XP = 7000; // top rank (Diamond I) threshold

  const GROUPS = {
    Chest: ['Chest'],
    Shoulders: ['Shoulders', 'Lateral Delts', 'Rear Delts'],
    Back: ['Back', 'Lats', 'Lower Lats', 'Scapula', 'Spinal Erectors'],
    Biceps: ['Biceps', 'Brachialis'],
    Triceps: ['Triceps'],
    Forearms: ['Forearms', 'Grip', 'Wrists'],
    Core: ['Core', 'Deep Core', 'Full Core', 'Obliques', 'Hip Flexors'],
    Quads: ['Quads'],
    Glutes: ['Glutes'],
    Hamstrings: ['Hamstrings'],
    Calves: ['Calves']
  };

  function dateKeyOf(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function days(count, now) {
    now = now || new Date();
    const out = [];
    for (let i = 0; i < count; i++) { const d = new Date(now); d.setDate(d.getDate() - i); out.push(dateKeyOf(d)); }
    return out;
  }

  function validDate(value, now) {
    now = now || new Date();
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKeyOf(new Date(value + 'T12:00:00')) === value && value <= dateKeyOf(now);
  }

  function rowId(event) { return event && event.id ? event.id : JSON.stringify(event); }

  function dedupe(events) {
    const seen = new Set(); const out = [];
    (events || []).forEach(event => { if (!event || typeof event !== 'object' || seen.has(rowId(event))) return; seen.add(rowId(event)); out.push(event); });
    return out;
  }

  // ── XP ──
  function xpOf(event) {
    if (!event) return 0;
    if (event.module === 'grind' && event.type === 'xp') return Math.max(0, Math.floor(Number(event.value && event.value.xp) || 0));
    if (event.module === 'gym' && event.type === 'workout_bonus') return 50;
    if (event.module === 'habits' && event.type === 'habit_bonus') return 25;
    return 0;
  }

  function totalXP(events) {
    return Math.floor(dedupe(events || []).reduce((sum, event) => sum + xpOf(event), 0));
  }

  function loggedXP(events) {
    return Math.floor(dedupe(events || []).reduce((sum, event) => sum + ((event.module === 'grind' && event.type === 'xp') ? xpOf(event) : 0), 0));
  }

  function rankFor(xp) {
    const index = Math.min(RANKS.length - 1, Math.max(0, Math.floor(xp / XP_PER_RANK)));
    return { rank: RANKS[index], rankIndex: index, nextRank: RANKS[index + 1] || null };
  }

  function totalCurve(events) {
    const xp = totalXP(events);
    return Object.assign({ totalXP: xp, level: Math.floor(xp / XP_PER_RANK) + 1, xpIntoLevel: xp % XP_PER_RANK, loggedXP: loggedXP(events), bonusXP: xp - loggedXP(events) }, rankFor(xp));
  }

  // ── Muscle ranks ──
  function muscleSetCount(events) {
    const counts = {};
    Object.keys(GROUPS).forEach(name => { counts[name] = 0; });
    let unclassified = 0;
    dedupe(events || []).forEach(event => {
      if (!event || event.module !== 'gym' || event.type !== 'session') return;
      const sets = event.value && Array.isArray(event.value.sets) ? event.value.sets : [];
      sets.forEach(set => {
        if (!set || set.isWarmup || !(Number(set.reps) > 0)) return;
        const labels = Array.isArray(set.muscles) ? set.muscles : [];
        const groups = Object.keys(GROUPS).filter(name => GROUPS[name].some(label => labels.includes(label)));
        if (!groups.length) unclassified++;
        groups.forEach(name => { counts[name]++; });
      });
    });
    return { counts, unclassified };
  }

  function muscleRanks(events) {
    const { counts, unclassified } = muscleSetCount(events);
    const groups = Object.keys(counts).map(name => {
      const sets = counts[name];
      return { name, sets, rank: sets ? RANKS[Math.min(RANKS.length - 1, Math.floor((sets - 1) / 10))] : null };
    });
    return { groups, unclassified };
  }

  // ── Streaks ──
  function streak(events, module, type, now) {
    const byDay = new Set();
    (events || []).forEach(event => {
      if (!event || event.module !== module || event.type !== type) return;
      const date = event.meta && typeof event.meta.date === 'string' ? event.meta.date : null;
      if (validDate(date, now)) byDay.add(date);
    });
    let count = 0;
    for (let i = 0; i < 365; i++) {
      const day = new Date(now || Date.now());
      day.setDate(day.getDate() - i);
      const key = dateKeyOf(day);
      if (byDay.has(key)) count++;
      else if (i > 0) break;
    }
    return count;
  }

  // ── Attributes (last-7-day window, mirrors legacy attribute formula) ──
  function attributes(events, now) {
    now = now || new Date();
    const week = days(7, now);
    const deduped = dedupe(events || []);
    const workoutDays = new Set();
    const skillDays = new Set();
    const grindFocusDays = new Set();
    const habitDone = new Map(); // date -> Set(habitId)
    const knownHabits = new Set();
    deduped.forEach(event => {
      const date = event.meta && event.meta.date;
      if (!validDate(date, now)) return;
      if (event.module === 'gym' && event.type === 'workout_done') workoutDays.add(date);
      if (event.module === 'gym' && event.type === 'workout_bonus') workoutDays.add(date);
      if (event.module === 'skills' && event.type === 'session') skillDays.add(date);
      if (event.module === 'habits' && event.type === 'habit_done') {
        if (!habitDone.has(date)) habitDone.set(date, new Set());
        if (event.value && typeof event.value.habitId === 'string') habitDone.get(date).add(event.value.habitId);
      }
      if (event.module === 'grind' && event.type === 'xp' && ['code', 'study', 'content', 'focus', 'other'].includes(event.value && event.value.cat)) grindFocusDays.add(date);
    });
    deduped.forEach(event => {
      if (event.module === 'habits' && event.type === 'habit_defined' && event.value && typeof event.value.habitId === 'string') knownHabits.add(event.value.habitId);
    });
    const habitCount = week.reduce((sum, date) => sum + (habitDone.get(date) ? habitDone.get(date).size : 0), 0);
    const habitTarget = knownHabits.size * 7;
    function attr(name, count, target, unit) { return { name, count, target, unit, score: target ? Math.round(Math.min(1, count / target) * 100) : 0 }; }
    const weekWorkouts = week.filter(d => workoutDays.has(d)).length;
    const scheduleTarget = weekWorkouts > 4 ? weekWorkouts : 4;
    const list = [
      attr('Training', weekWorkouts, scheduleTarget, 'workout days'),
      attr('Focus', week.filter(d => grindFocusDays.has(d)).length, 5, 'productive days'),
      attr('Discipline', habitCount, habitTarget, 'habit completions'),
      attr('Skill practice', week.filter(d => skillDays.has(d)).length, 3, 'practice days')
    ];
    return list;
  }

  function overall(events, now) {
    const list = attributes(events, now);
    return Math.round(list.reduce((sum, a) => sum + a.score, 0) / (list.length || 1));
  }

  function all(events, now) {
    return Object.assign(totalCurve(events), { attributes: attributes(events, now), ovr: overall(events, now), muscles: muscleRanks(events) });
  }

  return {
    TIERS, SUBS, XP_PER_RANK, RANKS, MAX_XP, GROUPS,
    dateKeyOf, days, validDate, dedupe, xpOf, totalXP, loggedXP, rankFor,
    totalCurve, muscleSetCount, muscleRanks, streak, attributes, overall, all
  };
})();

window.NexusStats = NexusStats;
