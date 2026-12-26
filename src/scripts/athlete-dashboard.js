(function () {
  'use strict';
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  };
  const el = id => document.getElementById(id);
  const dateKey = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  const shift = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d; };
  const text = (tag, content, className) => {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
  };
  const skillNames = [['planche', 'Planche', 5], ['frontlever', 'Front lever', 6], ['handstand', 'Handstand', 6], ['muscleup', 'Muscle-up', 5]];
  let heatWeeks = 8;
  function render() {
    if (!el('athleteTraining')) return;
    const now = new Date(), today = dateKey(now);
    const plan = window.NexusTrainingPlan;
    if (!plan) return;
    const schedule = plan.schedule(localStorage);
    const slot = schedule.indexOf(now.getDay());
    const gym = read('ibrahim_gym_v1', {});
    const savedSession = gym['active_session_' + today];
    const active = savedSession?.status === 'in_progress' ? savedSession : null;
    const complete = slot >= 0 && (gym['done_' + slot + '_' + today] || read('ibrahim_gym_done', {})[today]);
    const title = el('athleteTrainingTitle'), meta = el('athleteTrainingMeta');
    const exercises = el('athleteExercises'), link = el('athleteWorkoutLink');
    exercises.replaceChildren();
    if (slot < 0 && !active) {
      title.textContent = 'Recovery day';
      meta.textContent = 'No training scheduled today.';
      const next = Array.from({ length: 7 }, (_, i) => shift(now, i + 1)).find(d => schedule.includes(d.getDay()));
      if (next) exercises.append(text('p', 'Next · ' + plan.splits[schedule.indexOf(next.getDay())].name + ' · ' + next.toLocaleDateString(undefined, { weekday: 'long' })));
      link.textContent = 'View training plan →';
      link.href = '/gym.html';
    } else {
      const selected = active?.status === 'in_progress' && Number.isInteger(active.slot) && plan.splits[active.slot] ? active.slot : slot;
      const split = plan.splits[selected];
      if (!split) return;
      title.textContent = split.name;
      meta.textContent = (complete ? 'Completed · ' : '') + split.muscles;
      split.exercises.forEach(([name, summary]) => {
        const row = text('div', '', 'athlete-exercise');
        row.append(text('span', name), text('small', summary));
        exercises.append(row);
      });
      link.textContent = active?.status === 'in_progress' ? 'Continue workout →' : complete ? 'View workout →' : 'Start workout →';
      link.href = complete && !active ? '/gym.html' : '/gym.html?start=today';
    }
    const skills = read('cali_skills_v1', {});
    const skillRows = el('athleteSkillRows');
    skillRows.replaceChildren();
    skillNames.forEach(([key, name, max]) => {
      const value = Number(skills[key]?.level);
      const level = Number.isInteger(value) ? Math.max(0, Math.min(max, value)) : 0;
      const row = text('div', '', 'athlete-skill');
      const label = text('div', '', 'athlete-skill-label');
      const started = level > 0 || (Array.isArray(skills[key]?.sessions) && skills[key].sessions.length > 0);
      label.append(text('strong', name), text('small', started ? level + ' / ' + max + ' stages completed' : 'Not started'));
      const track = text('div', '', 'athlete-track'), fill = text('span', '');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', name);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(max));
      track.setAttribute('aria-valuenow', String(level));
      fill.style.width = (level / max * 100) + '%';
      track.append(fill); row.append(label, track); skillRows.append(row);
    });
    const todayRows = el('athleteTodayRows');
    todayRows.replaceChildren();
    const habits = read('wellness:habits', []), done = read('wellness:done:' + today, []);
    if (Array.isArray(habits) && habits.length) {
      const count = habits.filter(h => Array.isArray(done) && done.includes(h.id)).length;
      todayRows.append(text('p', 'Habits · ' + count + ' / ' + habits.length + ' completed', 'athlete-today-line'));
    } else todayRows.append(text('p', 'No habits set up yet', 'athlete-today-line'));
    const grind = read('grind_log_v1', {});
    const events = window.NexusEvents?.all() || [];
    const logs = Array.isArray(grind.logs) ? grind.logs.filter(l => l && l.date === today) : [];
    const grindEvents = events.filter(e => e.module === 'grind' && e.meta?.date === today);
    const count = grindEvents.length || logs.length;
    todayRows.append(text('p', count ? count + ' Grind Log ' + (count === 1 ? 'entry' : 'entries') + ' today' : 'No Grind Log entries today', 'athlete-today-line'));
    const dates = new Set();
    Object.entries(gym).forEach(([key, value]) => {
      const match = key.match(/^done_\d+_(\d{4}-\d{2}-\d{2})$/);
      if (match && value) dates.add(match[1]);
    });
    Object.entries(read('ibrahim_gym_done', {})).forEach(([date, value]) => { if (value) dates.add(date); });
    events.filter(e => e.module === 'gym' && e.type === 'workout_done' && /^\d{4}-\d{2}-\d{2}$/.test(e.meta?.date || '')).forEach(e => dates.add(e.meta.date));
    const monday = shift(now, -((now.getDay() + 6) % 7));
    const week = el('weekDays');
    if (week) Array.from(week.children).forEach((cell, index) => {
      const day = shift(monday, index), key = dateKey(day);
      const slot = schedule.indexOf(day.getDay());
      cell.querySelector('.athlete-day-label')?.remove();
      cell.append(text('small', slot < 0 ? 'Rest' : plan.splits[slot].name.split(' + ')[0], 'athlete-day-label'));
      cell.classList.toggle('athlete-day-done', dates.has(key));
      cell.title = (slot < 0 ? 'Recovery day' : plan.splits[slot].name) + (dates.has(key) ? ' · Completed' : '');
    });
    const weekSummary = el('weekStripSummary');
    if (weekSummary) {
      const count = Array.from({ length: 7 }, (_, i) => dateKey(shift(monday, i))).filter(d => dates.has(d)).length;
      weekSummary.textContent = count + ' training day' + (count === 1 ? '' : 's') + ' logged';
    }
    const heat = el('athleteHeatmap');
    heat.replaceChildren();
    let trainedDays = 0;
    for (let i = heatWeeks * 7 - 1; i >= 0; i--) {
      const key = dateKey(shift(now, -i));
      if (dates.has(key)) trainedDays++;
      const cell = text('span', '', dates.has(key) ? 'is-trained' : '');
      cell.title = key + (dates.has(key) ? ' · Training completed' : ' · No completed training logged');
      heat.append(cell);
    }
    const summary = el('athleteHeatSummary');
    if (summary) summary.textContent = trainedDays + ' training ' + (trainedDays === 1 ? 'day' : 'days') + ' in the last ' + heatWeeks + ' weeks';
    heat.setAttribute('aria-label', summary ? summary.textContent : 'Recent training days');
    const recent = el('athleteRecent');
    recent.replaceChildren();
    const latest = [...dates].filter(d => d <= today).sort().reverse().slice(0, 3);
    if (!latest.length) recent.append(text('p', 'Finish a workout to start your training history.', 'athlete-muted'));
    else latest.forEach(d => {
      const hist = gym['hist_' + d];
      recent.append(text('p', (hist?.dayName || 'Workout') + ' · ' + d, 'athlete-today-line'));
    });
  }
  window.NexusAthleteDashboard = { render };
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.athlete-range [data-weeks]').forEach(button => {
      button.addEventListener('click', () => {
        heatWeeks = Number(button.dataset.weeks);
        document.querySelectorAll('.athlete-range [data-weeks]').forEach(item => {
          item.setAttribute('aria-pressed', String(item === button));
        });
        render();
      });
    });
    render();
  });
  ['storage', 'nexus:sync-deleted', 'nexus-events-append', 'nexus-backup-restored'].forEach(name => window.addEventListener(name, render));
})();
