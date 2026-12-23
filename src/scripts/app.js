// NEXUS application bootstrap.
// This file runs synchronously in each page head so the saved theme and the
// initial navigation state are applied before the browser paints the shell.
(function bootstrapNexus() {
  'use strict';

  // ─── CONFIGURATION ───────────────────────────────────────────────
  const THEME_KEYS = ['midnight', 'arctic-white', 'lock-in'];
  const DEFAULT_THEME = 'midnight';
  const THEME_ALIASES = {
    'nexus-dark': 'midnight',
    amethyst: 'midnight',
    periwinkle: 'midnight',
    peri: 'midnight',
    focus: 'midnight',
    arctic: 'arctic-white',
    ice: 'arctic-white',
  };

  function normalizeTheme(theme) {
    if (typeof theme !== 'string') return null;
    const normalizedTheme = Object.prototype.hasOwnProperty.call(THEME_ALIASES, theme)
      ? THEME_ALIASES[theme]
      : theme;
    return THEME_KEYS.includes(normalizedTheme) ? normalizedTheme : null;
  }

  // ─── STORAGE ─────────────────────────────────────────────────────
  function readStoredTheme() {
    try {
      const savedTheme = window.localStorage.getItem('nexus-theme')
        || window.localStorage.getItem('nexus_theme');
      const normalizedTheme = normalizeTheme(savedTheme);
      if (normalizedTheme) return normalizedTheme;

      const storedIndex = window.localStorage.getItem('nexus-theme-index');
      const themeIndex = storedIndex === null ? NaN : Number(storedIndex);
      if (Number.isInteger(themeIndex) && THEME_KEYS[themeIndex]) return THEME_KEYS[themeIndex];
    } catch (error) {
      console.warn('[NEXUS] theme preference read failed', error);
    }

    return DEFAULT_THEME;
  }

  // ─── ROUTING ─────────────────────────────────────────────────────
  function getInitialRoute() {
    const path = window.location.pathname.replace(/\\/g, '/');
    const fileName = path.split('/').pop() || 'index.html';

    if (window.location.hash === '#goals-section' && isHomePath(fileName)) return 'goals';
    if (isHomePath(fileName)) return 'home';
    if (fileName === 'facescan.html' || fileName === 'facescan') return 'facescan';
    if (fileName === 'health.html' || fileName === 'health') return 'wellness';
    if (fileName === 'gym.html' || fileName === 'gym') return 'gym';
    if (fileName === 'progression-tab.html' || fileName === 'progression-tab' || fileName === 'skills') return 'calisthenics';
    if (fileName === 'grind-log.html' || fileName === 'grind-log' || fileName === 'grind') return 'grind';
    if (fileName === 'brain.html' || fileName === 'brain') return 'brain';

    return 'home';
  }

  function isHomePath(fileName) {
    return fileName === '' || fileName === 'index.html' || fileName === 'index';
  }

  // ─── BOOT ────────────────────────────────────────────────────────
  document.documentElement.setAttribute('data-theme', readStoredTheme());
  document.documentElement.setAttribute('data-initial-route', getInitialRoute());
  document.documentElement.classList.add('js-loading', 'nexus-ready');
})();
