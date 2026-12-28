/* NEXUS athlete dashboard — Phase 1.
   Reads local and hydrated state, then renders the 28-day working-set map,
   body stats, strength/volume, recent sessions, goals context and the existing
   training cards. Stored workout data is never rewritten. */
(function () {
  'use strict';

  const WORKOUT_PREFIX = 'nexus_workout_';
  const WEIGHT_KEY = 'gym_measurements_v1';
  const GOALS_KEY = 'long_goals_v1';
  const SLEEP_KEY = 'wellness:sleep';
  const RECOVERY_KEY = 'wellness:recovery';
  const HEALTH_CACHE_KEY = 'nexus_health_github_cache_v1';
  const HYDRATION_FIXED = [GOALS_KEY, 'ibrahim_gym_done', 'gym_schedule_v1', WEIGHT_KEY, SLEEP_KEY, RECOVERY_KEY, HEALTH_CACHE_KEY];

  const CANONICAL_GROUPS = ['Chest', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Core', 'Back', 'Glutes', 'Quads', 'Hamstrings', 'Calves'];
  const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const LABEL_TO_CANONICAL = {
    chest: 'Chest',
    shoulders: 'Shoulders', delts: 'Shoulders', 'lateral delts': 'Shoulders', 'rear delts': 'Shoulders',
    biceps: 'Biceps', brachialis: 'Biceps',
    triceps: 'Triceps',
    forearms: 'Forearms', grip: 'Forearms', wrists: 'Forearms',
    core: 'Core', 'deep core': 'Core', 'full core': 'Core', obliques: 'Core', 'hip flexors': 'Core',
    back: 'Back', lats: 'Back', 'lower lats': 'Back', scapula: 'Back', 'spinal erectors': 'Back',
    glutes: 'Glutes', glute: 'Glutes',
    quads: 'Quads', quadriceps: 'Quads',
    hamstrings: 'Hamstrings',
    calves: 'Calves'
  };

  /* Exercise-level labels for the four fixed gym splits. Used only when reading
     old gym quick logs that carry no exercise-level scope or schema marker. */
  const OLD_GYM_EXERCISE_MUSCLES = [
    [['Chest', 'Triceps', 'Shoulders'], ['Shoulders', 'Triceps'], ['Triceps', 'Chest', 'Shoulders'], ['Core']],
    [['Back', 'Biceps'], ['Back', 'Biceps'], ['Back', 'Biceps'], ['Core']],
    [['Quads', 'Glutes'], ['Hamstrings'], ['Calves'], ['Core']],
    [['Triceps', 'Chest', 'Shoulders'], ['Biceps'], ['Shoulders'], ['Core']]
  ];

  function $(id) { return document.getElementById(id); }
  function readJson(storage, key, fallback) {
    try {
      const value = JSON.parse(storage.getItem(key));
      return value == null ? fallback : value;
    } catch (_) { return fallback; }
  }
  function pad2(value) { return String(value).padStart(2, '0'); }
  function localDateKey(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function parseDateKey(key) {
    if (typeof key !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return localDateKey(date) === key ? date : null;
  }
  function isValidDateKey(key) { return parseDateKey(key) !== null; }
  function shiftDateKey(key, amount) {
    const date = parseDateKey(key);
    if (!date) return key;
    date.setDate(date.getDate() + amount);
    return localDateKey(date);
  }
  function recentDateKeys(now, count) {
    const end = localDateKey(now);
    return Array.from({ length: count }, (_, index) => shiftDateKey(end, -(count - 1 - index)));
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }
  function formatNum(value) {
    const n = Number(value) || 0;
    return Math.abs(n) >= 1000 ? n.toLocaleString() : String(Math.round(n * 100) / 100);
  }
  function formatWeight(value) { return (Math.round(Number(value) * 10) / 10).toFixed(1); }
  function formatShortDate(key) {
    const date = parseDateKey(key);
    return date ? MONTHS[date.getMonth()] + ' ' + date.getDate() : '';
  }
  function formatHeadlineDate(now) {
    const d = now instanceof Date ? now : new Date(now);
    return DOW_SHORT[d.getDay()].toUpperCase() + ' · ' + MONTHS[d.getMonth()].toUpperCase() + ' ' + d.getDate();
  }
  function salutation(now) {
    const hour = (now instanceof Date ? now : new Date(now)).getHours();
    if (hour >= 5 && hour < 12) return 'Good morning';
    if (hour >= 12 && hour < 17) return 'Good afternoon';
    if (hour >= 17 && hour < 21) return 'Good evening';
    return 'Good night';
  }

  function canonicalMuscles(labels) {
    if (!Array.isArray(labels)) return [];
    const result = [];
    labels.forEach((label) => {
      const canonical = LABEL_TO_CANONICAL[String(label == null ? '' : label).trim().toLowerCase()];
      if (canonical && result.indexOf(canonical) === -1) result.push(canonical);
    });
    return result;
  }

  function oldGymMuscles(dayIndex, log) {
    const slot = Number(dayIndex);
    const split = Number.isInteger(slot) ? OLD_GYM_EXERCISE_MUSCLES[slot] : null;
    if (!split) return [];
    const rawId = log && log.id != null ? String(log.id) : '';
    const match = /^(\d+):(\d+)$/.exec(rawId);
    if (!match) return [];
    const muscles = split[Number(match[1])];
    return Array.isArray(muscles) ? muscles.slice() : [];
  }

  function sessionIdentity(session) {
    if (session.sessionId) return session.sessionId;
    if (session.source === 'gym') return 'gym:' + session.dayIndex;
    return 'live:' + (session.startTs || (session.session && session.session.date) || 'legacy');
  }

  function collectSessions(record) {
    const data = record && record.data && typeof record.data === 'object' ? record.data : record;
    const sessions = new Map();
    function add(session) {
      if (!session || typeof session !== 'object') return;
      sessions.set(sessionIdentity(session), session);
    }
    if (data && (data.source || data.startTs || data.session || (Array.isArray(data.log) && data.log.length))) {
      add(Object.assign({}, data, { sessionId: sessionIdentity(data) }));
    }
    if (data && Array.isArray(data.sessions)) data.sessions.forEach(add);
    return Array.from(sessions.values());
  }

  function exerciseName(session, log) {
    if (log.exName) return log.exName;
    if (session.source !== 'gym') return log.exId || 'Working set';
    const plan = typeof window !== 'undefined' ? window.NexusTrainingPlan : null;
    const index = Number(String(log.id == null ? '' : log.id).split(':')[0]);
    return (plan && plan.splits[session.dayIndex] && plan.splits[session.dayIndex].exercises[index] && plan.splits[session.dayIndex].exercises[index][0]) || log.exId || 'Gym set';
  }

  function sessionList(storage, dates) {
    const wanted = new Set(dates);
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.indexOf(WORKOUT_PREFIX) === 0) keys.push(key);
    }
    const result = [];
    keys.forEach((key) => {
      const date = key.slice(WORKOUT_PREFIX.length);
      if (!wanted.has(date)) return;
      const record = readJson(storage, key, null);
      if (!record) return;
      collectSessions(record).forEach((session) => {
        const isGym = session.source === 'gym';
        const gymSchema = Number(session.muscleSchema) || 0;
        const seen = new Set();
        const detailedLogs = [];
        (Array.isArray(session.log) ? session.log : []).forEach((log) => {
          if (!log || log.isWarmup || !(Number(log.reps) > 0)) return;
          const setId = isGym
            ? (log.id != null ? 'gym:' + String(log.id) : 'gym-ex:' + (log.exId || '') + ':' + (log.set == null ? '' : log.set) + ':' + (log.ts || ''))
            : 'live:' + (log.exId || '') + ':' + (log.set == null ? '' : log.set) + ':' + (log.ts || log.id || '');
          if (seen.has(setId)) return;
          seen.add(setId);
          const exerciseLevel = gymSchema >= 2 || log.muscleScope === 'exercise';
          const muscles = isGym
            ? (exerciseLevel && Array.isArray(log.muscles) ? canonicalMuscles(log.muscles) : oldGymMuscles(session.dayIndex, log))
            : canonicalMuscles(log.muscles);
          detailedLogs.push({
            id: log.id,
            exId: log.exId,
            exName: exerciseName(session, log),
            reps: Number(log.reps),
            weight: Number(log.weight) || 0,
            unit: log.unit || 'reps',
            muscles,
            date,
            source: session.source || 'live'
          });
        });
        if (detailedLogs.length) result.push({
          date,
          id: sessionIdentity(session),
          source: session.source || 'live',
          dayIndex: session.dayIndex,
          finished: !!(session.finished || session.done),
          logs: detailedLogs
        });
      });
    });
    return result.sort((a, b) => b.date.localeCompare(a.date));
  }

  function trainingSummary(storage, now = new Date()) {
    const keys = recentDateKeys(now, 28);
    const sessions = sessionList(storage, keys);
    const lastSeven = new Set(keys.slice(-7));
    const groups = {};
    CANONICAL_GROUPS.forEach((name) => { groups[name] = { sets: 0, lastTrained: null }; });
    let totalWorkingSets = 0;
    let workingSets7d = 0;
    let sessionsCount = 0;
    let unclassifiedSets = 0;

    sessions.forEach((session) => {
      let sessionSets = 0;
      session.logs.forEach((log) => {
        totalWorkingSets += 1;
        sessionSets += 1;
        if (lastSeven.has(session.date)) workingSets7d += 1;
        if (!log.muscles.length) { unclassifiedSets += 1; return; }
        log.muscles.forEach((name) => {
          if (!groups[name]) return;
          groups[name].sets += 1;
          if (!groups[name].lastTrained || session.date > groups[name].lastTrained) groups[name].lastTrained = session.date;
        });
      });
      if (sessionSets > 0) sessionsCount += 1;
    });

    return {
      windowStart: keys[0],
      windowEnd: keys[keys.length - 1],
      groups,
      totalWorkingSets,
      workingSets7d,
      sessionsCount,
      unclassifiedSets,
      sessions
    };
  }

  function heatLevel(count) {
    const n = Number(count) || 0;
    if (n <= 0) return 0;
    if (n <= 15) return 1;
    if (n <= 39) return 2;
    return 3;
  }

  function latestByDate(entries, options) {
    if (!Array.isArray(entries)) return null;
    const opts = options || {};
    let best = null;
    entries.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object' || !isValidDateKey(entry.date)) return;
      const value = opts.value(entry);
      if (value == null) return;
      const rawTs = Number(entry.ts);
      const stamp = Number.isFinite(rawTs) ? rawTs : 0;
      const betterStamp = opts.preferLast ? stamp >= (best ? best.stamp : -Infinity) : stamp > (best ? best.stamp : -Infinity);
      if (!best || entry.date > best.date || (entry.date === best.date && betterStamp)) {
        best = { value, date: entry.date, stamp, index, entry };
      }
    });
    return best ? { value: best.value, date: best.date, ts: best.stamp, entry: best.entry } : null;
  }

  function latestWeight(entries) {
    if (!Array.isArray(entries)) return null;
    const byDate = new Map();
    entries.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || !isValidDateKey(entry.date)) return;
      const weight = Number(entry.weightKg);
      if (!Number.isFinite(weight) || weight < 20 || weight > 400) return;
      const rawTs = Number(entry.ts);
      const stamp = Number.isFinite(rawTs) ? rawTs : 0;
      const existing = byDate.get(entry.date);
      if (!existing || stamp >= existing.ts) byDate.set(entry.date, { weightKg: weight, date: entry.date, ts: stamp });
    });
    let best = null;
    byDate.forEach((item) => { if (!best || item.date > best.date) best = item; });
    return best;
  }

  function weightHistory(entries) {
    if (!Array.isArray(entries)) return [];
    const byDate = new Map();
    entries.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || !isValidDateKey(entry.date)) return;
      const weight = Number(entry.weightKg);
      if (!Number.isFinite(weight) || weight < 20 || weight > 400) return;
      const rawTs = Number(entry.ts);
      const stamp = Number.isFinite(rawTs) ? rawTs : 0;
      const existing = byDate.get(entry.date);
      if (!existing || stamp >= existing.ts) byDate.set(entry.date, { weightKg: weight, date: entry.date, ts: stamp });
    });
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-12);
  }

  function readBodyStats(storage, now = new Date()) {
    const training = trainingSummary(storage, now);
    const weight = latestWeight(readJson(storage, WEIGHT_KEY, []));
    const sleep = latestByDate(readJson(storage, SLEEP_KEY, []), {
      value: (entry) => {
        const value = Number(entry.dur);
        return Number.isFinite(value) && value > 0 ? value : null;
      }
    });
    const recovery = latestByDate(readJson(storage, RECOVERY_KEY, []), {
      value: (entry) => {
        const value = Number(entry.score);
        return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
      }
    });
    const cache = readJson(storage, HEALTH_CACHE_KEY, null);
    const cacheData = cache && cache.data && typeof cache.data === 'object' ? cache.data : {};
    const metric = (key) => latestByDate(cacheData[key], {
      value: (entry) => {
        const value = Number(entry.value);
        return Number.isFinite(value) && value > 0 ? value : null;
      }
    });
    const hrv = metric('hrv');
    const rhr = metric('rhr');
    return {
      weight: weight ? { weightKg: weight.weightKg, date: weight.date } : null,
      sleep: sleep ? { hours: sleep.value, date: sleep.date } : null,
      recovery: recovery ? { score: recovery.value, date: recovery.date } : null,
      hrv: hrv ? { value: hrv.value, date: hrv.date } : null,
      rhr: rhr ? { value: rhr.value, date: rhr.date } : null,
      training
    };
  }

  function validateWeight(input, dateKey, now = new Date()) {
    const raw = String(input == null ? '' : input).trim();
    if (!raw) return { ok: false, error: 'Enter a weight in kilograms.' };
    if (/^\d+\.\d{2,}$/.test(raw)) return { ok: false, error: 'Use at most one decimal place.' };
    if (!/^\d+(\.\d)?$/.test(raw)) return { ok: false, error: 'Enter a number between 20 and 400 kg.' };
    const weight = Number(raw);
    if (!Number.isFinite(weight) || weight < 20 || weight > 400) {
      return { ok: false, error: 'Enter a weight between 20 and 400 kg.' };
    }
    if (!isValidDateKey(dateKey)) return { ok: false, error: 'Choose a valid date.' };
    if (dateKey > localDateKey(now)) return { ok: false, error: 'Date cannot be in the future.' };
    return { ok: true, weightKg: Math.round(weight * 10) / 10, date: dateKey };
  }

  function appendWeightEntry(measurements, entry) {
    const list = Array.isArray(measurements) ? measurements.slice() : [];
    list.push(entry);
    return list;
  }

  function getLongGoals(storage) {
    const goals = readJson(storage, GOALS_KEY, []);
    return Array.isArray(goals) ? goals : [];
  }
  function goalProgress(goal) {
    const current = Number(goal && goal.current) || 0;
    const target = Number(goal && goal.target) || 0;
    const start = Number(goal && goal.start != null ? goal.start : (goal && goal.current)) || 0;
    let pct;
    if (goal && goal.direction === 'down') {
      const denom = start - target;
      pct = denom !== 0 ? ((start - current) / denom) * 100 : (current <= target ? 100 : 0);
    } else {
      pct = target !== 0 ? (current / target) * 100 : 0;
    }
    pct = Math.max(0, Math.min(100, pct));
    if (!Number.isFinite(pct)) pct = 0;
    return { pct, current, target };
  }
  function goalsSummary(goals) {
    const list = Array.isArray(goals) ? goals : [];
    const done = list.filter((goal) => goalProgress(goal).pct >= 100).length;
    return { total: list.length, done, active: list.length - done };
  }
  function buildContext(training, goals) {
    const summary = goalsSummary(goals);
    const goalLine = summary.total
      ? (summary.done > 0 ? summary.done + ' of ' + summary.total + ' goals complete.' : summary.total + ' goal' + (summary.total === 1 ? '' : 's') + ' tracked.')
      : 'No goals pinned yet.';
    if (!training.totalWorkingSets) return 'No working sets in the last 28 days. Start with one session. ' + goalLine;
    let leader = null;
    CANONICAL_GROUPS.forEach((name) => {
      const info = training.groups[name];
      if (info.sets > 0 && (!leader || info.sets > leader.sets)) leader = { name, sets: info.sets };
    });
    const trainingLine = training.workingSets7d + ' working set' + (training.workingSets7d === 1 ? '' : 's') + ' in the last 7 days.'
      + (leader ? ' ' + leader.name + ' leads the 28-day map at ' + leader.sets + '.' : '');
    return trainingLine + ' ' + goalLine;
  }

  function renderHeadline(now, training, goals) {
    const dateEl = $('adDate');
    if (dateEl) dateEl.textContent = formatHeadlineDate(now);
    const greeting = $('adGreeting');
    if (greeting) greeting.textContent = salutation(now) + ',';
    const context = $('adContext');
    if (context) context.textContent = buildContext(training, goals);
  }

  let selectedMuscle = 'Chest';
  let lastTraining = null;
  function muscleTitle(name, info) {
    const count = info.sets + ' working ' + (info.sets === 1 ? 'set' : 'sets') + ' in 28 days';
    return name + ': ' + count + (info.lastTrained ? ', last trained ' + formatShortDate(info.lastTrained) : '');
  }
  function renderTraining(training) {
    lastTraining = training;
    const totalEl = $('mapTotal');
    if (totalEl) totalEl.textContent = String(training.totalWorkingSets);
    const sessionsEl = $('mapSessions');
    if (sessionsEl) sessionsEl.textContent = training.sessionsCount + ' session' + (training.sessionsCount === 1 ? '' : 's');

    document.querySelectorAll('.ad-map-svg .muscle-region').forEach((region) => {
      const name = region.getAttribute('data-muscle');
      const info = training.groups[name] || { sets: 0, lastTrained: null };
      const level = heatLevel(info.sets);
      region.classList.remove('level-1', 'level-2', 'level-3');
      if (level > 0) region.classList.add('level-' + level);
      region.setAttribute('data-level', String(level));
      const title = region.querySelector('title');
      if (title) title.textContent = muscleTitle(name, info);
    });

    const legend = $('muscleLegend');
    if (legend) {
      legend.innerHTML = CANONICAL_GROUPS.map((name) => {
        const info = training.groups[name];
        const level = heatLevel(info.sets);
        const last = info.lastTrained ? 'Last ' + formatShortDate(info.lastTrained) : 'Not trained';
        const label = name + ': ' + info.sets + ' working ' + (info.sets === 1 ? 'set' : 'sets') + ', ' + (info.lastTrained ? 'last trained ' + formatShortDate(info.lastTrained) : 'not trained in 28 days');
        return '<li class="ad-muscle-row" data-level="' + level + '" data-muscle="' + name + '">'
          + '<button type="button" class="ad-muscle-btn" data-muscle="' + name + '" aria-pressed="' + (name === selectedMuscle) + '" aria-label="' + label + '">'
          + '<span class="ad-muscle-dot" aria-hidden="true"></span>'
          + '<span class="ad-muscle-copy"><strong>' + name + '</strong><small>' + last + '</small></span>'
          + '<span class="ad-muscle-count">' + info.sets + ' ' + (info.sets === 1 ? 'set' : 'sets') + '</span>'
          + '</button></li>';
      }).join('');
    }

    const detail = $('muscleDetail');
    if (detail && training.groups[selectedMuscle]) {
      const info = training.groups[selectedMuscle];
      detail.textContent = selectedMuscle + ' · ' + info.sets + ' working ' + (info.sets === 1 ? 'set' : 'sets')
        + (info.lastTrained ? ' · Last trained ' + formatShortDate(info.lastTrained) : ' · Not trained in 28 days');
    }

    const note = $('muscleMapNote');
    if (note) {
      const parts = [];
      if (!training.totalWorkingSets) {
        parts.push('No working sets logged in the last 28 days. Log a set in Gym or Live Workout to start your map.');
      } else {
        parts.push(training.totalWorkingSets + ' working ' + (training.totalWorkingSets === 1 ? 'set' : 'sets') + ' across '
          + training.sessionsCount + ' ' + (training.sessionsCount === 1 ? 'session' : 'sessions') + ' in the last 28 days.');
      }
      if (training.unclassifiedSets) {
        parts.push(training.unclassifiedSets + ' unclassified ' + (training.unclassifiedSets === 1 ? 'set is' : 'sets are') + ' not shown.');
      }
      parts.push('Warm-ups are excluded. Old gym quick logs are mapped by exercise, not by split label.');
      note.textContent = parts.join(' ');
    }
  }

  function setText(id, value) { const el = $(id); if (el) el.textContent = value; }
  function renderWeightTrend(history) {
    const host = $('weightTrend');
    if (!host) return;
    if (!history.length) {
      host.innerHTML = '<span class="ad-trend-empty">No weight history yet</span>';
      host.setAttribute('aria-label', 'No weight history yet');
      return;
    }
    const values = history.map((item) => item.weightKg);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spread = max - min || 1;
    host.innerHTML = history.map((item) => {
      const height = 24 + Math.round(((item.weightKg - min) / spread) * 52);
      return '<span class="ad-trend-bar" style="height:' + height + '%" title="' + formatShortDate(item.date) + ': ' + formatWeight(item.weightKg) + ' kg"></span>';
    }).join('');
    const first = history[0], last = history[history.length - 1];
    const diff = last.weightKg - first.weightKg;
    const direction = history.length > 1 ? (Math.abs(diff) < 0.05 ? ' · stable' : ' · ' + (diff > 0 ? '+' : '') + formatWeight(diff) + ' kg') : '';
    host.setAttribute('aria-label', 'Bodyweight trend: ' + formatWeight(last.weightKg) + ' kg on ' + formatShortDate(last.date) + direction);
  }

  function renderBodyStats(stats, storage) {
    const weight = stats.weight;
    setText('bodyWeight', weight ? formatWeight(weight.weightKg) : '—');
    setText('bodyWeightMeta', weight ? 'Latest · ' + formatShortDate(weight.date) : 'No weight logged');
    renderWeightTrend(weightHistory(readJson(storage, WEIGHT_KEY, [])));
    const sleep = stats.sleep;
    setText('bodySleep', sleep ? Number(sleep.hours).toFixed(1) : '—');
    setText('bodySleepMeta', sleep ? 'Manual log · ' + formatShortDate(sleep.date) : 'No sleep logged');
    const recovery = stats.recovery;
    setText('bodyRecovery', recovery ? String(Math.round(recovery.score)) : '—');
    setText('bodyRecoveryMeta', recovery ? 'Check-in · ' + formatShortDate(recovery.date) : 'No check-in logged');
    const hrv = stats.hrv;
    setText('bodyHrv', hrv ? String(Math.round(hrv.value)) : '—');
    setText('bodyHrvMeta', hrv ? 'Import cache · ' + formatShortDate(hrv.date) : 'No import cache');
    const rhr = stats.rhr;
    setText('bodyRhr', rhr ? String(Math.round(rhr.value)) : '—');
    setText('bodyRhrMeta', rhr ? 'Import cache · ' + formatShortDate(rhr.date) : 'No import cache');
    const training = stats.training;
    setText('bodyTraining', String(training.totalWorkingSets));
    setText('bodyTrainingMeta', training.totalWorkingSets
      ? training.sessionsCount + ' ' + (training.sessionsCount === 1 ? 'session' : 'sessions') + ' · 28 days'
      : 'No sessions · 28 days');
  }

  function recentTrainingSessions(storage, now, days = 56) {
    return sessionList(storage, recentDateKeys(now, days));
  }

  function renderStrength(storage, now) {
    const sessions = recentTrainingSessions(storage, now, 56);
    const allLogs = [];
    sessions.forEach((session) => session.logs.forEach((log) => allLogs.push(log)));
    let weighted = null, hold = null, reps = null;
    allLogs.forEach((log) => {
      const load = Number(log.weight) || 0;
      const count = Number(log.reps) || 0;
      if (load > 0 && count > 0) {
        const oneRm = load * (1 + count / 30);
        if (!weighted || oneRm > weighted.oneRm) weighted = { oneRm, load, reps: count, name: log.exName };
      }
      if (log.unit === 'sec' || /hold|hang|plank/i.test(log.exName || '')) {
        if (!hold || count > hold.reps) hold = { reps: count, name: log.exName };
      } else if (!reps || count > reps.reps) {
        reps = { reps: count, name: log.exName };
      }
    });
    let headline = 'No working sets in the last 8 weeks.';
    if (weighted) headline = 'Estimated 1RM ' + weighted.oneRm.toFixed(1) + ' kg · ' + weighted.name + ' (' + formatWeight(weighted.load) + ' kg × ' + weighted.reps + ')';
    else if (hold) headline = 'Best hold ' + hold.reps + 's · ' + hold.name;
    else if (reps) headline = 'Best set ' + reps.reps + ' reps · ' + reps.name;
    setText('strengthHeadline', headline);

    const weeks = Array.from({ length: 8 }, (_, index) => {
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
      end.setDate(end.getDate() - (7 - index) * 7);
      const start = new Date(end);
      start.setDate(start.getDate() - 6);
      return { start: localDateKey(start), end: localDateKey(end), volume: 0, reps: 0, sets: 0 };
    });
    const hasWeight = allLogs.some((log) => (Number(log.weight) || 0) > 0);
    allLogs.forEach((log) => {
      const week = weeks.find((item) => log.date >= item.start && log.date <= item.end);
      if (!week) return;
      week.sets += 1;
      week.reps += Number(log.reps) || 0;
      week.volume += (Number(log.weight) || 0) * (Number(log.reps) || 0);
    });
    const values = weeks.map((week) => hasWeight ? week.volume : week.reps);
    const max = Math.max(1, ...values);
    const host = $('strengthBars');
    if (host) {
      host.innerHTML = weeks.map((week, index) => {
        const value = values[index];
        const label = (hasWeight ? Math.round(value) + ' kg' : Math.round(value) + ' reps') + ' · ' + formatShortDate(week.start) + '–' + formatShortDate(week.end);
        return '<div class="ad-bar" data-week="' + index + '" aria-label="' + label + '" title="' + label + '">'
          + '<span class="ad-bar-value">' + (value ? Math.round(value).toLocaleString() : '—') + '</span>'
          + '<span class="ad-bar-track"><i style="height:' + (value ? Math.max(4, Math.round(value / max * 100)) : 0) + '%"></i></span>'
          + '<small>' + formatShortDate(week.start) + '</small></div>';
      }).join('');
      host.setAttribute('aria-label', hasWeight ? 'Weighted training volume by week, last 8 weeks' : 'Bodyweight reps by week, last 8 weeks');
    }
    const unitNote = hasWeight ? 'Weekly weighted volume in kilograms. Highest volume shown first in the bars.' : 'No external load is logged in this window, so volume shows bodyweight reps.';
    setText('strengthNote', 'Estimated 1RM uses the Epley formula. ' + unitNote + ' Empty weeks show a dash.');
  }

  function renderMix(training) {
    const entries = CANONICAL_GROUPS
      .map((name, index) => ({ name, sets: training.groups[name].sets, color: 'var(--chart-' + ((index % 5) + 1) + ')' }))
      .filter((item) => item.sets > 0)
      .sort((a, b) => b.sets - a.sets);
    const total = entries.reduce((sum, item) => sum + item.sets, 0);
    const donut = $('trainingMixDonut');
    const legend = $('trainingMixLegend');
    if (donut) {
      if (!total) {
        donut.className = 'ad-donut is-empty';
        donut.style.background = '';
        donut.innerHTML = '<span class="ad-donut-empty">No sets</span>';
        donut.setAttribute('aria-label', 'No working sets in the last 28 days');
      } else {
        let cursor = 0;
        const stops = entries.map((item) => {
          const start = cursor;
          cursor += (item.sets / total) * 100;
          return item.color + ' ' + start.toFixed(2) + '% ' + cursor.toFixed(2) + '%';
        });
        donut.className = 'ad-donut has-data';
        donut.style.background = 'conic-gradient(' + stops.join(', ') + ')';
        donut.innerHTML = '<span class="ad-donut-center"><strong>' + total + '</strong><small>sets</small></span>';
        donut.setAttribute('aria-label', 'Workout mix: ' + entries.map((item) => item.name + ' ' + item.sets).join(', '));
      }
    }
    if (legend) {
      if (!total) legend.innerHTML = '<li class="ad-mix-empty">Log a working set to build your training mix.</li>';
      else legend.innerHTML = entries.map((item) => '<li class="ad-mix-row"><i style="background:' + item.color + '" aria-hidden="true"></i><span>' + item.name + '</span><strong>' + item.sets + '</strong><small>' + Math.round(item.sets / total * 100) + '%</small></li>').join('');
    }
  }

  function renderRecent(sessions) {
    const host = $('recentSessions');
    if (!host) return;
    if (!sessions.length) {
      host.innerHTML = '<p class="athlete-muted">No working sets logged yet. Finish a Gym or Live Workout session to see it here.</p>';
      return;
    }
    const plan = window.NexusTrainingPlan;
    host.innerHTML = sessions.slice(0, 6).map((session) => {
      const gym = session.source === 'gym';
      const name = gym ? ('Gym · ' + (plan && plan.splits[session.dayIndex] ? plan.splits[session.dayIndex].name : 'Split ' + (Number(session.dayIndex) + 1))) : 'Live workout';
      const exercises = Array.from(new Set(session.logs.map((log) => log.exName))).slice(0, 4).join(' · ');
      return '<article class="ad-session-row"><div><strong>' + escapeHtml(name) + '</strong><span>' + formatShortDate(session.date) + ' · ' + session.logs.length + ' ' + (session.logs.length === 1 ? 'set' : 'sets') + '</span><small>' + escapeHtml(exercises) + '</small></div><span class="ad-session-badge">' + (session.finished ? 'Done' : 'Logged') + '</span></article>';
    }).join('');
  }

  /* ── Existing training cards (kept from the athlete shell) ────────────── */
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; }
  }
  function textNode(tag, content, className) {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
  }
  const skillNames = [['planche', 'Planche', 5], ['frontlever', 'Front lever', 6], ['handstand', 'Handstand', 6], ['muscleup', 'Muscle-up', 5]];
  let heatWeeks = 8;
  function renderTrainingPlan(now) {
    if (!$('athleteTraining')) return;
    const plan = window.NexusTrainingPlan;
    if (!plan) return;
    const today = localDateKey(now);
    const schedule = plan.schedule(localStorage);
    const slot = schedule.indexOf(now.getDay());
    const gym = read('ibrahim_gym_v1', {});
    const savedSession = gym['active_session_' + today];
    const active = savedSession && savedSession.status === 'in_progress' ? savedSession : null;
    const complete = slot >= 0 && (gym['done_' + slot + '_' + today] || read('ibrahim_gym_done', {})[today]);
    const title = $('athleteTrainingTitle'), meta = $('athleteTrainingMeta');
    const exercises = $('athleteExercises'), link = $('athleteWorkoutLink');
    if (!title || !meta || !exercises || !link) return;
    exercises.replaceChildren();
    if (slot < 0 && !active) {
      title.textContent = 'Recovery day';
      meta.textContent = 'No training scheduled today.';
      const next = Array.from({ length: 7 }, (_, i) => { const d = new Date(now); d.setDate(d.getDate() + i + 1); return d; }).find((d) => schedule.includes(d.getDay()));
      if (next) exercises.append(textNode('p', 'Next · ' + plan.splits[schedule.indexOf(next.getDay())].name + ' · ' + next.toLocaleDateString(undefined, { weekday: 'long' })));
      link.textContent = 'View training plan →';
      link.href = '/gym.html';
    } else {
      const selected = active && Number.isInteger(active.slot) && plan.splits[active.slot] ? active.slot : slot;
      const split = plan.splits[selected];
      if (!split) return;
      title.textContent = split.name;
      meta.textContent = (complete ? 'Completed · ' : '') + split.muscles;
      split.exercises.forEach(([name, summary]) => {
        const row = textNode('div', '', 'athlete-exercise');
        row.append(textNode('span', name), textNode('small', summary));
        exercises.append(row);
      });
      link.textContent = active ? 'Continue workout →' : complete ? 'View workout →' : 'Start workout →';
      link.href = complete && !active ? '/gym.html' : '/gym.html?start=today';
    }
  }
  function renderSkills() {
    const host = $('athleteSkillRows');
    if (!host) return;
    const skills = read('cali_skills_v1', {});
    host.replaceChildren();
    skillNames.forEach(([key, name, max]) => {
      const value = Number(skills[key] && skills[key].level);
      const level = Number.isInteger(value) ? Math.max(0, Math.min(max, value)) : 0;
      const started = level > 0 || (Array.isArray(skills[key] && skills[key].sessions) && skills[key].sessions.length > 0);
      const row = textNode('div', '', 'athlete-skill');
      const label = textNode('div', '', 'athlete-skill-label');
      label.append(textNode('strong', name), textNode('small', started ? level + ' / ' + max + ' stages completed' : 'Not started'));
      const track = textNode('div', '', 'athlete-track'), fill = textNode('span', '');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', name);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(max));
      track.setAttribute('aria-valuenow', String(level));
      fill.style.width = (level / max * 100) + '%';
      track.append(fill);
      row.append(label, track);
      host.append(row);
    });
  }
  function renderToday(now) {
    const host = $('athleteTodayRows');
    if (!host) return;
    host.replaceChildren();
    const today = localDateKey(now);
    const habits = read('wellness:habits', []), done = read('wellness:done:' + today, []);
    if (Array.isArray(habits) && habits.length) {
      const count = habits.filter((h) => Array.isArray(done) && done.includes(h.id)).length;
      host.append(textNode('p', 'Habits · ' + count + ' / ' + habits.length + ' completed', 'athlete-today-line'));
    } else host.append(textNode('p', 'No habits set up yet', 'athlete-today-line'));
  }
  function trainingDates(now) {
    const gym = read('ibrahim_gym_v1', {});
    const dates = new Set();
    Object.entries(gym).forEach(([key, value]) => {
      const match = key.match(/^done_\d+_(\d{4}-\d{2}-\d{2})$/);
      if (match && value) dates.add(match[1]);
    });
    Object.entries(read('ibrahim_gym_done', {})).forEach(([date, value]) => { if (value) dates.add(date); });
    const events = window.NexusEvents && window.NexusEvents.all ? window.NexusEvents.all() : [];
    events.filter((e) => e.module === 'gym' && e.type === 'workout_done' && /^\d{4}-\d{2}-\d{2}$/.test(e.meta && e.meta.date || '')).forEach((e) => dates.add(e.meta.date));
    return { dates, gym, now };
  }
  function renderConsistency(now) {
    if (!$('weekDays')) return;
    const plan = window.NexusTrainingPlan;
    if (!plan) return;
    const { dates, gym } = trainingDates(now);
    const schedule = plan.schedule(localStorage);
    const monday = new Date(now);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const week = $('weekDays');
    Array.from(week.children).forEach((cell, index) => {
      const day = new Date(monday);
      day.setDate(day.getDate() + index);
      const key = localDateKey(day);
      const slot = schedule.indexOf(day.getDay());
      const old = cell.querySelector('.athlete-day-label');
      if (old) old.remove();
      cell.append(textNode('small', slot < 0 ? 'Rest' : plan.splits[slot].name.split(' + ')[0], 'athlete-day-label'));
      cell.classList.toggle('athlete-day-done', dates.has(key));
      cell.title = (slot < 0 ? 'Recovery day' : plan.splits[slot].name) + (dates.has(key) ? ' · Completed' : '');
    });
    const weekSummary = $('weekStripSummary');
    if (weekSummary) {
      const count = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(d.getDate() + i); return localDateKey(d); }).filter((d) => dates.has(d)).length;
      weekSummary.textContent = count + ' training day' + (count === 1 ? '' : 's') + ' logged';
    }
    const heat = $('athleteHeatmap');
    if (heat) {
      heat.replaceChildren();
      let trainedDays = 0;
      for (let i = heatWeeks * 7 - 1; i >= 0; i--) {
        const key = shiftDateKey(localDateKey(now), -i);
        if (dates.has(key)) trainedDays += 1;
        const cell = textNode('span', '', dates.has(key) ? 'is-trained' : '');
        cell.title = key + (dates.has(key) ? ' · Training completed' : ' · No completed training logged');
        heat.append(cell);
      }
      const summary = $('athleteHeatSummary');
      if (summary) summary.textContent = trainedDays + ' training ' + (trainedDays === 1 ? 'day' : 'days') + ' in the last ' + heatWeeks + ' weeks';
      heat.setAttribute('aria-label', summary ? summary.textContent : 'Recent training days');
    }
    const recent = $('athleteRecent');
    if (recent) {
      recent.replaceChildren();
      const latest = [...dates].filter((d) => d <= localDateKey(now)).sort().reverse().slice(0, 3);
      if (!latest.length) recent.append(textNode('p', 'Finish a workout to start your training history.', 'athlete-muted'));
      else latest.forEach((d) => {
        const hist = gym['hist_' + d];
        recent.append(textNode('p', ((hist && hist.dayName) || 'Workout') + ' · ' + d, 'athlete-today-line'));
      });
    }
  }

  /* ── Weight sheet ─────────────────────────────────────────────────────── */
  function openWeightSheet() {
    const background = $('weightSheetBg');
    if (!background) return;
    const dateInput = $('weightDateInput'), weightInput = $('weightInput'), error = $('weightError');
    const today = localDateKey(new Date());
    if (dateInput) { dateInput.value = today; dateInput.max = today; }
    if (weightInput) weightInput.value = '';
    if (error) { error.textContent = ''; error.hidden = true; }
    background.hidden = false;
    background.classList.add('show');
    if (weightInput) weightInput.focus();
    const trigger = $('weightSheetOpen');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
  }
  function closeWeightSheet() {
    const background = $('weightSheetBg');
    if (!background) return;
    const active = document.activeElement;
    if (active && background.contains(active) && typeof active.blur === 'function') active.blur();
    background.classList.remove('show');
    background.hidden = true;
    const trigger = $('weightSheetOpen');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (typeof trigger.focus === 'function') trigger.focus({ preventScroll: true });
    }
  }
  function submitWeightSheet(event) {
    if (event) event.preventDefault();
    const weightInput = $('weightInput'), dateInput = $('weightDateInput'), error = $('weightError');
    const check = validateWeight(weightInput ? weightInput.value : '', dateInput ? dateInput.value : '', new Date());
    if (!check.ok) {
      if (error) { error.textContent = check.error; error.hidden = false; }
      if (weightInput) weightInput.focus();
      return;
    }
    const existing = readJson(localStorage, WEIGHT_KEY, []);
    const next = appendWeightEntry(existing, { date: check.date, ts: Date.now(), weightKg: check.weightKg });
    const nx = window.NexusSync;
    if (nx && typeof nx.save === 'function') nx.save(WEIGHT_KEY, next).catch(() => {});
    else { try { localStorage.setItem(WEIGHT_KEY, JSON.stringify(next)); } catch (_) {} }
    closeWeightSheet();
    render();
  }

  function render() {
    if (!document.querySelector('.athlete-dash')) return;
    const now = new Date();
    const training = trainingSummary(localStorage, now);
    const stats = readBodyStats(localStorage, now);
    const goals = getLongGoals(localStorage);
    renderHeadline(now, training, goals);
    renderTraining(training);
    renderBodyStats(stats, localStorage);
    renderStrength(localStorage, now);
    renderMix(training);
    renderRecent(recentTrainingSessions(localStorage, now, 28));
    renderTrainingPlan(now);
    renderSkills();
    renderToday(now);
    renderConsistency(now);
  }

  let hydration = null;
  let hydrationQueued = false;
  function hydrateDashboardFromCloud() {
    if (hydration) { hydrationQueued = true; return hydration; }
    const nx = window.NexusSync;
    if (!nx || typeof nx.load !== 'function') return Promise.resolve();
    hydration = (async function () {
      const days = recentDateKeys(new Date(), 56);
      const workoutLoads = days.map((day) => {
        if (window.NexusWorkoutStore && typeof window.NexusWorkoutStore.load === 'function') return window.NexusWorkoutStore.load(day).catch(() => null);
        return nx.load(WORKOUT_PREFIX + day).catch(() => null);
      });
      const fixedLoads = HYDRATION_FIXED.map((key) => nx.load(key).catch(() => null));
      await Promise.all(workoutLoads.concat(fixedLoads));
      render();
    })().finally(() => {
      hydration = null;
      if (hydrationQueued) {
        hydrationQueued = false;
        hydrateDashboardFromCloud();
      }
    });
    return hydration;
  }

  function init() {
    if (!document.querySelector('.athlete-dash')) return;
    const legend = $('muscleLegend');
    if (legend) legend.addEventListener('click', (event) => {
      const button = event.target.closest('.ad-muscle-btn');
      if (!button) return;
      selectedMuscle = button.getAttribute('data-muscle');
      if (lastTraining) renderTraining(lastTraining);
      const next = legend.querySelector('.ad-muscle-btn[data-muscle="' + selectedMuscle + '"]');
      if (next) next.focus({ preventScroll: true });
    });
    const map = document.querySelector('.ad-map-body');
    if (map) map.addEventListener('click', (event) => {
      const region = event.target.closest('.muscle-region');
      if (!region) return;
      selectedMuscle = region.getAttribute('data-muscle');
      if (lastTraining) renderTraining(lastTraining);
    });

    const weightForm = $('weightForm'), openWeight = $('weightSheetOpen'), sheet = $('weightSheetBg');
    if (openWeight) openWeight.addEventListener('click', openWeightSheet);
    const cancel = $('weightSheetCancel'), dismiss = $('weightSheetDismiss');
    if (cancel) cancel.addEventListener('click', closeWeightSheet);
    if (dismiss) dismiss.addEventListener('click', closeWeightSheet);
    if (weightForm) weightForm.addEventListener('submit', submitWeightSheet);
    if (sheet) sheet.addEventListener('click', (event) => { if (event.target === sheet) closeWeightSheet(); });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (sheet && !sheet.hidden) { closeWeightSheet(); if (openWeight) openWeight.focus(); }
    });

    document.querySelectorAll('.athlete-range [data-weeks]').forEach((button) => {
      button.addEventListener('click', () => {
        heatWeeks = Number(button.dataset.weeks);
        document.querySelectorAll('.athlete-range [data-weeks]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        renderConsistency(new Date());
      });
    });

    render();
    window.addEventListener('storage', render);
    window.addEventListener('pageshow', render);
    window.addEventListener('nexus:sync-deleted', render);
    window.addEventListener('nexus:sync-complete', render);
    window.addEventListener('nexus-backup-restored', render);
    window.addEventListener('nexus-progression-change', render);
    window.addEventListener('nexus:body-data-change', render);
    window.addEventListener('nexus-events-append', render);
  }

  window.NexusAthleteDashboard = {
    CANONICAL_GROUPS,
    OLD_GYM_EXERCISE_MUSCLES,
    canonicalMuscles,
    oldGymMuscles,
    trainingSummary,
    heatLevel,
    latestWeight,
    readBodyStats,
    validateWeight,
    appendWeightEntry,
    goalsSummary,
    goalProgress,
    buildContext,
    render,
    hydrateDashboardFromCloud
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
