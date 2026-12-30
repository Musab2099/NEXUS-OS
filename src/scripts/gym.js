(() => {
  'use strict';

  const LS = 'ibrahim_gym_v1';
  const PR_LS = 'gym_pr_v1';
  const MEAS_LS = 'gym_measurements_v1';
  const SCHEDULE_LS = 'gym_schedule_v1';
  const DONE_LS = 'ibrahim_gym_done';
  const DEFAULT_SCHEDULE = [1, 2, 4, 5];
  const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const SHORT_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SPLITS = window.NexusTrainingPlan.splits;

  const $ = (selector) => document.querySelector(selector);
  const safe = (value, fallback) => { try { const parsed = JSON.parse(localStorage.getItem(value)); return parsed == null ? fallback : parsed; } catch { return fallback; } };
  const dateKey = (date = new Date()) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  const fmt = (date) => new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(date);
  const clone = (value) => JSON.parse(JSON.stringify(value));

  let state = safe(LS, {});
  let previewSlot = null;
  let draftSchedule = null;
  let elapsedTick = null;
  let restTick = null;

  function persistState() {
    if (window.NexusSync?.save) window.NexusSync.save(LS, state).catch(() => {});
    else localStorage.setItem(LS, JSON.stringify(state));
  }
  function persist(key, value) {
    if (window.NexusSync?.save) window.NexusSync.save(key, value).catch(() => {});
    else localStorage.setItem(key, JSON.stringify(value));
  }
  function schedule() {
    const stored = safe(SCHEDULE_LS, DEFAULT_SCHEDULE);
    return Array.isArray(stored) && stored.length === 4 && stored.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? stored : clone(DEFAULT_SCHEDULE);
  }
  function slotForDow(day) { return schedule().indexOf(day); }
  function todaySlot() { return slotForDow(new Date().getDay()); }
  function sessionKey() { return `active_session_${dateKey()}`; }
  function activeSession() { const session = state[sessionKey()]; return session?.status === 'in_progress' ? session : null; }
  function saveSession(session) { state[sessionKey()] = session; persistState(); syncWorkout(session); }
  function doneMap() { const map = safe(DONE_LS, {}); return map && typeof map === 'object' ? map : {}; }
  function doneFor(date, slot) { return Boolean(state[`done_${slot}_${date}`]) || Number(doneMap()[date]) > 0; }
  function workoutSlot() { const actual = todaySlot(); return actual === -1 ? (previewSlot ?? 0) : actual; }
  function restSecs(value) { const match = String(value).match(/(\d+)/); return match ? Number(match[1]) : 60; }
  function totalSets(slot) { return SPLITS[slot].exercises.reduce((total, [, summary]) => total + Number(summary.match(/\d+/)?.[0] || 0), 0); }
  function completedSets(session) { return Object.values(session?.sets || {}).filter((set) => set.done).length; }
  function chime() { if (typeof window.nexusChime === 'function') window.nexusChime(); }
  function haptic() { if (navigator.vibrate) navigator.vibrate(12); }

  function syncWorkout(session) {
    if (!window.NexusWorkoutStore) return;
    const slot = session.slot;
    const loggedSets = Object.entries(session.sets || {}).filter(([, set]) => set.done).map(([id, set]) => ({
      id, reps: Number(set.reps) || 0, weight: Number(set.weight) || 0, source: 'gym', muscleScope: 'exercise',
      muscles: (window.NexusTrainingPlan.muscleTargets[slot]?.[Number(id.split(':')[0])] || []).slice()
    }));
    window.NexusWorkoutStore.save(dateKey(), { source: 'gym', sessionId: `gym:${slot}`, dayIndex: slot, finished: session.status === 'finished', done: session.status === 'finished', startTs: session.startedAt, log: loggedSets }).then(() => window.dispatchEvent(new Event('nexus:body-data-change'))).catch(() => {});
  }

  function renderHeader() { $('#todayDate').textContent = fmt(new Date()); }
  function weekDate(index) { const now = new Date(); const mondayOffset = (now.getDay() + 6) % 7; const date = new Date(now); date.setDate(now.getDate() - mondayOffset + index); return date; }
  function renderWeek() {
    const currentSchedule = schedule(); const today = dateKey(); const selected = previewSlot ?? (todaySlot() === -1 ? 0 : todaySlot());
    let completed = 0;
    $('#weekStrip').innerHTML = Array.from({ length: 7 }, (_, index) => {
      const date = weekDate(index); const dow = date.getDay(); const slot = currentSchedule.indexOf(dow); const training = slot !== -1; const key = dateKey(date); const done = training && doneFor(key, slot); if (done) completed += 1;
      const classes = ['week-day', training ? 'training day-tab' : '', key === today ? 'today' : '', slot === selected ? 'selected active' : '', done ? 'done' : ''].filter(Boolean).join(' ');
      const label = training ? `${SHORT_DOW[dow]} · ${SPLITS[slot].name}` : `${SHORT_DOW[dow]} · Recovery`;
      return `<button class="${classes}" data-slot="${slot}" data-dow="${dow}" type="button" ${training ? `style="--day-color:${SPLITS[slot].color}"` : ''} aria-label="${escapeHtml(label)}"><span class="week-day-name">${SHORT_DOW[dow]}</span><span class="week-day-number">${date.getDate()}</span><span class="week-day-status">${done ? '✓' : training ? '•' : '–'}</span>${training ? `<span class="day-tab-label" hidden>${escapeHtml(label)}</span>` : ''}</button>`;
    }).join('');
    $('#weekSummary').textContent = `${completed} / 4 complete`; const insight = document.getElementById('gymInsight'); if (insight) { const actualSlot = todaySlot(); if (completed >= 4) insight.textContent = 'All four sessions complete this week.'; else if (actualSlot !== -1 && doneFor(today, actualSlot)) insight.textContent = `${completed} of 4 sessions done this week · ${SPLITS[actualSlot].name} complete`; else if (actualSlot !== -1) insight.textContent = `${completed} of 4 sessions done · today is ${SPLITS[actualSlot].name}`; else { const next = upcoming(); insight.textContent = `${completed} of 4 sessions done · rest day · next ${SHORT_DOW[next.date.getDay()]} ${SPLITS[next.slot].name}`; } }
    $('#weekStrip').querySelectorAll('.week-day').forEach((button) => button.addEventListener('click', () => {
      const slot = Number(button.dataset.slot); previewSlot = Number.isInteger(slot) && slot >= 0 ? slot : null; renderWeek(); renderToday();
    }));
  }
  function upcoming() { const currentSchedule = schedule(); const now = new Date(); for (let offset = 1; offset <= 7; offset += 1) { const date = new Date(now); date.setDate(now.getDate() + offset); const slot = currentSchedule.indexOf(date.getDay()); if (slot !== -1) return { date, slot, offset }; } return { date: now, slot: 0, offset: 0 }; }
  function renderToday() {
    const actualSlot = todaySlot(); const preview = previewSlot ?? (actualSlot === -1 ? 0 : actualSlot); const current = SPLITS[preview]; const inProgress = activeSession();
    $('#weekPreview').innerHTML = preview !== actualSlot ? `Previewing <strong>${escapeHtml(current.name)}</strong>. Today’s workout remains unchanged.` : `Today’s split: <strong>${escapeHtml(current.name)}</strong>.`;
    if (actualSlot === -1) {
      const next = upcoming(); const countdown = next.offset === 1 ? 'tomorrow' : `in ${next.offset} days`;
      const previewRows = current.exercises.map(([name, summary]) => `<li class="ex-row"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(summary)}</span></li>`).join('');
      const restSlot = workoutSlot();
      const status = state[`done_${restSlot}_${dateKey()}`] ? 'Workout complete ✓' : state[`missed_${restSlot}_${dateKey()}`] ? 'Workout missed' : 'Mark workout done';
      $('#todayCard').innerHTML = `<span class="eyebrow">Recovery day</span><h2>Active Recovery &amp; Sleep</h2><p>Walk, hydrate, mobilize, and protect tonight’s sleep window.</p><ul class="workout-summary"><li><strong>Next: ${escapeHtml(SPLITS[next.slot].name)}</strong><span>${fmt(next.date)} · ${countdown}</span></li></ul><ul id="exerciseList" hidden>${previewRows}</ul><div class="rest-links"><a class="text-link" href="#mobility">Bedtime Stretches &amp; Mobility</a><a class="text-link" href="/health.html">Open Wellness</a></div><div class="legacy-status-actions"><button class="status-button ${status === 'Workout complete ✓' ? 'complete' : ''}" id="doneBtnEl" type="button">${status}</button><button class="status-button ${status === 'Workout missed' ? 'missed' : ''}" id="missedBtnEl" type="button">${status === 'Workout missed' ? 'Missed' : 'Mark missed'}</button></div>`;
      bindStatusActions(restSlot);
      return;
    }
    const actual = SPLITS[actualSlot]; const shown = SPLITS[preview]; const exercises = shown.exercises.map(([name, summary]) => `<li class="ex-row"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(summary)}</span></li>`).join('');
    const status = state[`done_${actualSlot}_${dateKey()}`] ? 'Workout complete ✓' : state[`missed_${actualSlot}_${dateKey()}`] ? 'Workout missed' : 'Mark workout done';
    $('#todayCard').innerHTML = `<span class="eyebrow">Today’s workout</span><h2>${escapeHtml(actual.name)}</h2><p>${escapeHtml(actual.muscles)}</p><ul class="workout-summary" id="exerciseList">${exercises}</ul><div class="workout-actions"><button class="primary-button" id="startWorkout" type="button">${inProgress ? 'Continue Workout' : 'Start Workout'}</button></div><div class="legacy-status-actions"><button class="status-button ${status === 'Workout complete ✓' ? 'complete' : ''}" id="doneBtnEl" type="button">${status}</button><button class="status-button ${status === 'Workout missed' ? 'missed' : ''}" id="missedBtnEl" type="button">${status === 'Workout missed' ? 'Missed' : 'Mark missed'}</button></div>`;
    $('#startWorkout').addEventListener('click', () => openWorkout(actualSlot));
    bindStatusActions(actualSlot);
  }
  function bindStatusActions(slot) {
    $('#doneBtnEl')?.addEventListener('click', () => setManualStatus(slot, 'done'));
    $('#missedBtnEl')?.addEventListener('click', () => setManualStatus(slot, 'missed'));
  }
  function setManualStatus(slot, status) {
    const key = dateKey(); const done = status === 'done';
    state[`done_${slot}_${key}`] = done;
    state[`missed_${slot}_${key}`] = !done && status === 'missed';
    state[`hist_${key}`] = { day: slot, dayName: SPLITS[slot].name, done, missed: state[`missed_${slot}_${key}`] };
    persistState();
    if (done) {
      const map = doneMap(); map[key] = Math.max(1, Number(map[key]) || 0); persist(DONE_LS, map); awardWorkout(key, slot);
    }
    renderToday(); renderWeek(); renderInsights();
  }
  function isDesktopGym() { return typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches; }
  function openWorkout(slot) {
    let session = activeSession();
    if (!session || session.slot !== slot) { session = { status: 'in_progress', slot, startedAt: Date.now(), sets: {}, restEndsAt: null }; saveSession(session); }
    $('#activeWorkout').hidden = false; document.documentElement.classList.add('nx-workout-open'); document.body.style.overflow = 'hidden'; renderActive();
    // Desktop renders the active workout as an in-pane panel (not a fullscreen
    // overlay): move focus into it so keyboard users land in the session.
    if (isDesktopGym()) { const panel = $('#activeWorkout'); if (panel && typeof panel.focus === 'function') panel.focus({ preventScroll: true }); }
  }
  function closeWorkout() {
    const wasOpen = !$('#activeWorkout').hidden;
    $('#activeWorkout').hidden = true; document.documentElement.classList.remove('nx-workout-open'); document.body.style.overflow = ''; clearInterval(elapsedTick); clearInterval(restTick); elapsedTick = null; restTick = null; renderToday();
    // Desktop: return focus to the workout trigger after the card re-renders.
    if (wasOpen && isDesktopGym()) { const start = document.getElementById('startWorkout'); if (start && typeof start.focus === 'function') start.focus({ preventScroll: true }); }
  }
  function formatSeconds(seconds) { const safeSeconds = Math.max(0, Math.floor(seconds)); return `${String(Math.floor(safeSeconds / 60)).padStart(2, '0')}:${String(safeSeconds % 60).padStart(2, '0')}`; }
  function renderActive() {
    const session = activeSession(); if (!session) return closeWorkout(); const split = SPLITS[session.slot]; const total = totalSets(session.slot);
    $('#activeTitle').textContent = split.name; $('#setProgress').textContent = `${completedSets(session)} / ${total} sets`;
    $('#activeExercises').innerHTML = split.exercises.map(([name, summary, rest], exerciseIndex) => {
      const count = Number(summary.match(/\d+/)?.[0] || 0);
      const sets = Array.from({ length: count }, (_, setIndex) => { const id = `${exerciseIndex}:${setIndex}`; const set = session.sets[id] || {}; return `<div class="active-set"><label>S${setIndex + 1}</label><input class="set-input" data-id="${id}" data-field="weight" value="${escapeHtml(set.weight)}" type="number" inputmode="decimal" min="0" placeholder="Weight" aria-label="${escapeHtml(name)} set ${setIndex + 1} weight"><input class="set-input" data-id="${id}" data-field="reps" value="${escapeHtml(set.reps)}" type="number" inputmode="numeric" min="0" placeholder="Reps" aria-label="${escapeHtml(name)} set ${setIndex + 1} reps"><button class="set-toggle ${set.done ? 'complete' : ''}" data-id="${id}" data-rest="${restSecs(rest)}" type="button" aria-label="Complete ${escapeHtml(name)} set ${setIndex + 1}">✓</button></div>`; }).join(''); return `<article class="active-exercise"><h3>${escapeHtml(name)}</h3><p>${escapeHtml(summary)} · Rest ${escapeHtml(rest)}</p>${sets}</article>`;
    }).join('');
    $('#activeExercises').querySelectorAll('.set-input').forEach((input) => input.addEventListener('change', () => { const current = activeSession(); current.sets[input.dataset.id] ||= {}; current.sets[input.dataset.id][input.dataset.field] = input.value; saveSession(current); }));
    $('#activeExercises').querySelectorAll('.set-toggle').forEach((button) => button.addEventListener('click', () => toggleSet(button.dataset.id, Number(button.dataset.rest))));
    clearInterval(elapsedTick); elapsedTick = setInterval(() => { const current = activeSession(); if ($('#activeWorkout').hidden || !current) return; $('#activeElapsed').textContent = formatSeconds((Date.now() - current.startedAt) / 1000); }, 500); $('#activeElapsed').textContent = formatSeconds((Date.now() - session.startedAt) / 1000); renderRestTimer();
  }
  function toggleSet(id, seconds) { const session = activeSession(); if (!session) return; session.sets[id] ||= { weight: '', reps: '' }; session.sets[id].done = !session.sets[id].done; if (session.sets[id].done) { session.restEndsAt = Date.now() + seconds * 1000; haptic(); chime(); } saveSession(session); renderActive(); }
  function renderRestTimer() { clearInterval(restTick); const update = () => { const session = activeSession(); const remaining = session?.restEndsAt ? Math.ceil((session.restEndsAt - Date.now()) / 1000) : 0; $('#restTimer').textContent = remaining > 0 ? formatSeconds(remaining) : 'Ready'; if (remaining <= 0) clearInterval(restTick); }; update(); restTick = setInterval(update, 250); }
  function finishWorkout() {
    const session = activeSession(); if (!session) return; session.status = 'finished'; session.finishedAt = Date.now(); saveSession(session);
    const key = dateKey(); state[`done_${session.slot}_${key}`] = true; state[`missed_${session.slot}_${key}`] = false; state[`hist_${key}`] = { day: session.slot, dayName: SPLITS[session.slot].name, done: true, completedSets: completedSets(session), finishedAt: session.finishedAt }; persistState();
    const done = doneMap(); done[key] = Math.max(1, Number(done[key]) || 0); persist(DONE_LS, done); awardWorkout(key, session.slot); closeWorkout(); renderWeek(); renderInsights(); if (window.nexusToast) window.nexusToast('Workout complete · +50 XP');
  }
  function awardWorkout(key, slot) {
    const legacy = safe('grind_log_v1', {});
    const legacyLogs = Array.isArray(legacy.logs) ? legacy.logs : [];
    if (legacyLogs.some((log) => log && log.date === key && (log.name === 'Gym Workout' || String(log.name).startsWith('Completed workout')))) return;
    const events = window.NexusEvents?.all?.() || [];
    if (events.some((event) => event && event.module === 'gym' && event.type === 'workout_bonus' && event.meta && event.meta.date === key)) return;
    const event = { name: `Completed workout (${SPLITS[slot].name})`, xp: 50, cat: 'fitness', date: key, ts: Date.now() };
    if (window.NexusEvents?.eventFromLog) window.NexusEvents.appendLocal(window.NexusEvents.eventFromLog(event));
    chime();
  }
  function renderInsights() {
    const prs = safe(PR_LS, {}); const prEntries = Object.entries(prs).flatMap(([name, values]) => (Array.isArray(values) ? values.slice(-1).map((value) => [name, value]) : [])).slice(-4); $('#prHistory').innerHTML = prEntries.length ? prEntries.map(([name, value]) => `<div class="compact-row"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(value?.value ?? value?.val ?? '—')} ${escapeHtml(value?.unit ?? '')}</span></div>`).join('') : '<span>No PRs logged yet.</span>';
    const history = Object.entries(state).filter(([key, value]) => key.startsWith('hist_') && value?.done).sort(([a], [b]) => b.localeCompare(a)).slice(0, 5); $('#recentSessions').innerHTML = history.length ? history.map(([key, value]) => `<div class="compact-row"><strong>${escapeHtml(value.dayName || 'Workout')}</strong><span>${escapeHtml(key.slice(5))} · ${Number(value.completedSets) || 'completed'} sets</span></div>`).join('') : '<span>Finish a workout to start your history.</span>';
    const today = new Date(); $('#heatmap').innerHTML = Array.from({ length: 42 }, (_, index) => { const date = new Date(today); date.setDate(today.getDate() - 41 + index); const key = dateKey(date); const slot = slotForDow(date.getDay()); return `<span class="heatmap-cell ${slot !== -1 && doneFor(key, slot) ? 'done' : ''} ${key === dateKey() ? 'today' : ''}" title="${key}"></span>`; }).join('');
    const measurements = safe(MEAS_LS, []); const recent = Array.isArray(measurements) ? measurements.at(-1) : null; $('#measurements').innerHTML = recent ? Object.entries(recent).filter(([key]) => !['date', 'ts'].includes(key)).slice(0, 6).map(([key, value]) => `<div class="compact-row"><strong>${escapeHtml(key)}</strong><span>${escapeHtml(value)}</span></div>`).join('') : '<span>No measurements logged yet.</span>';
  }
  function renderSettings() { const selected = draftSchedule || schedule(); $('#splitPicker').innerHTML = DOW.map((name, day) => `<button type="button" class="${selected.includes(day) ? 'selected' : ''}" data-day="${day}">${name.slice(0, 3)}</button>`).join(''); $('#splitPicker').querySelectorAll('button').forEach((button) => button.addEventListener('click', () => { const day = Number(button.dataset.day); const next = new Set(draftSchedule || schedule()); if (next.has(day)) next.delete(day); else if (next.size < 4) next.add(day); draftSchedule = [...next].sort((a, b) => a - b); renderSettings(); })); }
  function initSettings() { const modal = $('#settingsModal'); $('#openSettings').addEventListener('click', () => { draftSchedule = clone(schedule()); renderSettings(); modal.showModal(); }); $('#saveSchedule').addEventListener('click', () => { if (!draftSchedule || draftSchedule.length !== 4) return; persist(SCHEDULE_LS, draftSchedule); draftSchedule = null; previewSlot = null; modal.close(); renderWeek(); renderToday(); }); }
  function syncThemeColor() {
    const themeColor = $('meta[name="theme-color"]');
    const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (themeColor && background) themeColor.setAttribute('content', background);
  }
  function init() { syncThemeColor(); new MutationObserver(syncThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); renderHeader(); renderWeek(); renderToday(); renderInsights(); initSettings(); $('#minimizeWorkout').addEventListener('click', closeWorkout); $('#finishWorkout').addEventListener('click', finishWorkout); if (activeSession()) renderToday(); window.addEventListener('nexus:sync-deleted', () => { state = safe(LS, {}); renderWeek(); renderToday(); renderInsights(); }); }
  // gym.js sits at the end of <body>, after all gym markup, so init() can render
  // immediately instead of waiting for deferred scripts. Rendering before first
  // paint keeps the week card / today card space stable (no late CLS).
  if (document.readyState === 'loading') init(); else init();
  if (new URLSearchParams(window.location.search).get('start') === 'today') {
    const slot = todaySlot();
    if (activeSession()) openWorkout(activeSession().slot);
    else if (slot >= 0 && !doneFor(dateKey(), slot)) openWorkout(slot);
    // Remove the launch flag so refreshing does not reopen the logger.
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }
})();
