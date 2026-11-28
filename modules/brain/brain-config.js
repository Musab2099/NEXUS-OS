export const REGION_KEYS = ['focus', 'body', 'people', 'create', 'habits'];

export const SOURCES = ['manual', 'import', 'module', 'api'];

export const DEFAULTS = {
  storageKey: 'nexus.brain.v1',
  halfLifeDays: 7,
  softCapK: 3,
  minHalfLifeDays: 1,
  maxHalfLifeDays: 60,
  maxWeight: 5,
  maxNoteLength: 500,
  streakGoal: 7,
  promptWeight: 2
};

export const REGION_META = [
  { key: 'focus', label: 'Focus', question: 'Did you get deep, uninterrupted work done?', colorRgb: [124, 58, 237] },
  { key: 'body', label: 'Body', question: 'Did you train, move, or recover on purpose?', colorRgb: [34, 211, 238] },
  { key: 'people', label: 'People', question: 'Did you invest real time in someone?', colorRgb: [244, 114, 182] },
  { key: 'create', label: 'Create', question: 'Did you build or make something new?', colorRgb: [251, 191, 36] },
  { key: 'habits', label: 'Habits', question: 'Did you keep a routine you committed to?', colorRgb: [52, 211, 153] }
];
