(function () {
  'use strict';
  const splits = [
    { name: 'Push + Core', muscles: 'Chest · Shoulders · Triceps · Core', color: 'var(--push)', exercises: [['Push-ups', '4 × 8–15', '75s'], ['Pike Push-ups', '3 × 6–10', '90s'], ['Dips', '3 × 6–12', '90s'], ['Hollow Hold', '3 × 30s', '60s']] },
    { name: 'Pull + Core', muscles: 'Back · Biceps · Core', color: 'var(--pull)', exercises: [['Pull-ups', '4 × 5–10', '90s'], ['Inverted Rows', '3 × 8–12', '75s'], ['Chin-ups', '3 × 6–10', '90s'], ['Hanging Knee Raises', '3 × 10–15', '60s']] },
    { name: 'Legs + Core', muscles: 'Quads · Glutes · Hamstrings · Core', color: 'var(--legs)', exercises: [['Bulgarian Split Squats', '3 × 8–12', '90s'], ['Nordic Curls', '3 × 5–8', '120s'], ['Calf Raises', '4 × 12–20', '60s'], ['Plank', '3 × 45s', '60s']] },
    { name: 'Arms + Aesthetics', muscles: 'Biceps · Triceps · Delts · Core', color: 'var(--core)', exercises: [['Diamond Push-ups', '3 × 8–15', '75s'], ['Bodyweight Curls', '3 × 10–15', '75s'], ['Lateral Raises', '3 × 12–15', '60s'], ['L-Sit Tucks', '4 × 15–30s', '60s']] },
  ];
  const defaultSchedule = [1, 2, 4, 5];
  function schedule(storage) {
    let days; try { days = JSON.parse(storage.getItem('gym_schedule_v1')); } catch {}
    return Array.isArray(days) && days.length === 4 && new Set(days).size === 4 && days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) ? days : defaultSchedule.slice();
  }
  // Exercise-level targets, in the same order as each split's exercises.
  const muscleTargets = [
    [['Chest','Triceps','Shoulders'],['Shoulders','Triceps'],['Triceps','Chest'],['Core']],
    [['Back','Biceps'],['Back','Biceps'],['Biceps','Back'],['Core']],
    [['Quads','Glutes'],['Hamstrings'],['Calves'],['Core']],
    [['Triceps','Chest'],['Biceps'],['Shoulders'],['Core']]
  ];
  window.NexusTrainingPlan = { splits, schedule, muscleTargets };
})();
