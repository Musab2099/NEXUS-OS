// NEXUS shared header controller.
// Pages own the static header markup; this file only wires behavior to it.
(function initializeTopbar() {
  'use strict';

  // ─── SERVICE WORKER ───────────────────────────────────────────────
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((error) => {
        console.warn('[NEXUS] service worker registration failed', error);
      });
    }, { once: true });
  }

  // ─── ROUTING ─────────────────────────────────────────────────────
  function getCurrentPageName() {
    const path = window.location.pathname.replace(/\\/g, '/');
    const fileName = path.split('/').pop() || 'index.html';

    if (fileName === 'index.html' || fileName === '' || fileName === 'index') return 'home';
    if (fileName === 'health.html' || fileName === 'health') return 'wellness';
    if (fileName === 'gym.html' || fileName === 'gym') return 'gym';
    if (fileName === 'progression-tab.html' || fileName === 'progression-tab' || fileName === 'skills') return 'calisthenics';
    if (fileName === 'grind-log.html' || fileName === 'grind-log' || fileName === 'grind') return 'grind';
    if (fileName === 'brain.html' || fileName === 'brain') return 'brain';
    if (fileName === 'facescan.html' || fileName === 'facescan') return 'facescan';

    return 'home';
  }

  function getActiveRoute() {
    const pageName = getCurrentPageName();
    return pageName === 'home' && window.location.hash === '#goals-section' ? 'goals' : pageName;
  }

  function setActiveRoute(links, route) {
    links.forEach((link) => {
      const isActive = link.getAttribute('data-route') === route;
      link.classList.toggle('active', isActive);
      link.classList.toggle('is-active', isActive);
      link.setAttribute('aria-current', isActive ? 'page' : 'false');
    });

    if (route) document.documentElement.setAttribute('data-initial-route', route);
    if (window.NexusMobileNav && typeof window.NexusMobileNav.sync === 'function') window.NexusMobileNav.sync();
    window.dispatchEvent(new CustomEvent('nexus:route-change', { detail: { route } }));
  }

  // ─── THEME MENU ──────────────────────────────────────────────────
  function closeThemeMenu(themeControl, themeButton) {
    if (!themeControl) return;
    themeControl.classList.remove('is-open');
    if (themeButton) themeButton.setAttribute('aria-expanded', 'false');
  }

  function markSelectedTheme(themeMenu, theme) {
    themeMenu.querySelectorAll('[data-theme-option]').forEach((option) => {
      const isSelected = option.getAttribute('data-theme-option') === theme;
      option.setAttribute('aria-checked', String(isSelected));
    });
  }

  function initializeThemeMenu(themeControl, themeButton, themeMenu) {
    if (!themeControl || !themeButton || !themeMenu) return;

    themeButton.addEventListener('click', () => {
      const isOpen = !themeControl.classList.contains('is-open');
      themeControl.classList.toggle('is-open', isOpen);
      themeButton.setAttribute('aria-expanded', String(isOpen));
    });

    themeMenu.querySelectorAll('[data-theme-option]').forEach((option) => {
      option.addEventListener('click', () => {
        if (window.NexusTheme) window.NexusTheme.set(option.getAttribute('data-theme-option'));
        closeThemeMenu(themeControl, themeButton);
      });
    });

    document.addEventListener('click', (event) => {
      if (!themeControl.contains(event.target)) closeThemeMenu(themeControl, themeButton);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && themeControl.classList.contains('is-open')) {
        closeThemeMenu(themeControl, themeButton);
        themeButton.focus();
      }
    });

    const fallbackTheme = document.documentElement.getAttribute('data-theme') || 'midnight';
    markSelectedTheme(themeMenu, window.NexusTheme ? window.NexusTheme.get() : (fallbackTheme === 'arctic' ? 'arctic-white' : fallbackTheme));
    window.addEventListener('nexus-theme-change', (event) => {
      markSelectedTheme(themeMenu, event.detail.theme);
    });
  }

  // ─── LOCAL ANCHOR NAVIGATION ─────────────────────────────────────
  function initializeLocalLinks(links, setRoute) {
    links.forEach((link) => {
      link.addEventListener('click', (event) => {
        const route = link.getAttribute('data-route');
        const href = link.getAttribute('href') || '';
        const isHomePage = getCurrentPageName() === 'home';
        const isLocalGoalsLink = route === 'goals' && isHomePage;
        const isLocalHomeLink = route === 'home' && isHomePage && href.includes('#');

        if (!isLocalGoalsLink && !isLocalHomeLink) return;

        event.preventDefault();
        const targetId = href.split('#')[1];
        const target = targetId ? document.getElementById(targetId) : null;
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (href.includes('#')) window.history.replaceState(null, '', href);
        setRoute(route);
      });
    });
  }

  // ─── WEB AUDIO CHIME ─────────────────────────────────────────────
  let audioContext = null;

  function getAudioContext() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    try {
      if (!audioContext) audioContext = new Context();
      if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
      return audioContext;
    } catch (error) {
      console.warn('[NEXUS] audio unavailable', error);
      return null;
    }
  }

  function playTone(context, frequency, startAt, duration) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, startAt);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(0.16, startAt + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.02);
  }

  /** Dual-tone crystal bell (880Hz → 1320Hz) plus haptics; synthesized, no assets. */
  function nexusChime() {
    let vibrated = false;
    try {
      if (typeof navigator.vibrate === 'function') vibrated = navigator.vibrate([80, 40, 100]);
    } catch (error) {
      vibrated = false;
    }
    const context = getAudioContext();
    if (!context) return vibrated;
    const startAt = context.currentTime + 0.01;
    playTone(context, 880, startAt, 0.5);
    playTone(context, 1320, startAt + 0.14, 0.62);
    return true;
  }

  window.nexusChime = nexusChime;

  // ─── TOAST ───────────────────────────────────────────────────────
  let toastTimer = null;

  function nexusToast(message) {
    if (!message) return;
    let toast = document.getElementById('nexusToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'nexusToast';
      toast.className = 'nx-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800);
  }

  window.nexusToast = nexusToast;

  // ─── BACKUP / RESTORE ────────────────────────────────────────────
  // Explicit keys plus pattern-matched per-day keys. Sync internals, the
  // device sync key, and the GitHub PAT are deliberately excluded.
  const BACKUP_KEYS = [
    'ibrahim_gym_v1', 'ibrahim_gym_done', 'gym_pr_v1', 'gym_measurements_v1',
    'gym_schedule_v1', 'ibrahim_stretch_v1', 'grind_log_v1', 'cali_skills_v1',
    'long_goals_v1', 'day_window_v1', 'wellness:habits', 'wellness:sleep',
    'wellness:recovery', 'wellness:dreams', 'wellness:journal',
    'facescan_last_scan', 'facescan_history_v1', 'nexus-theme', 'nexus_theme'
  ];
  const BACKUP_PATTERNS = [
    /^wellness:done:\d{4}-\d{2}-\d{2}$/,
    /^journal:entry:\d{4}-\d{2}-\d{2}$/,
    /^nexus_workout_\d{4}-\d{2}-\d{2}$/
  ];

  function isBackupKey(key) {
    return BACKUP_KEYS.includes(key) || BACKUP_PATTERNS.some((pattern) => pattern.test(key));
  }

  function collectBackupData() {
    const data = {};
    try {
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (!key || !isBackupKey(key)) continue;
        const raw = localStorage.getItem(key);
        if (raw != null) data[key] = raw;
      }
    } catch (error) {
      console.warn('[NEXUS backup] could not read local storage', error);
    }
    return data;
  }

  function backupDateStamp(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  /** Bundles every NEXUS data key into nexus-backup-YYYY-MM-DD.json and downloads it. */
  function exportJSON() {
    const data = collectBackupData();
    const keys = Object.keys(data);
    if (!keys.length) throw new Error('No NEXUS data found in this browser.');
    const payload = { app: 'NEXUS', version: 1, exportedAt: new Date().toISOString(), data };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const filename = 'nexus-backup-' + backupDateStamp(new Date()) + '.json';
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { filename, keys: keys.length };
  }

  /** Restores a backup produced by exportJSON; unknown keys are skipped. */
  async function importJSON(jsonString) {
    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (error) {
      throw new Error('That file is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('That file is not a NEXUS backup.');
    if (parsed.app != null && parsed.app !== 'NEXUS') throw new Error('That backup was not created by NEXUS.');
    const source = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : parsed;
    const restored = [];
    const syncEntries = {};
    const localEntries = {};
    let skipped = 0;
    const nx = window.NexusSync;
    Object.keys(source).forEach((key) => {
      if (!isBackupKey(key)) { skipped += 1; return; }
      const value = source[key];
      const raw = typeof value === 'string' ? value : JSON.stringify(value);
      if (key === 'nexus-theme' || key === 'nexus_theme' || /^journal:entry:\d{4}-\d{2}-\d{2}$/.test(key)) {
        localEntries[key] = raw;
      } else {
        if (!nx || typeof nx.restore !== 'function') throw new Error('Sync is unavailable. Open a NEXUS app page to restore data safely.');
        try { syncEntries[key] = typeof value === 'string' ? JSON.parse(value) : value; }
        catch (error) { throw new Error('Invalid data for ' + key + '; nothing was restored.'); }
      }
      restored.push(key);
    });
    if (!restored.length) throw new Error('No NEXUS data keys found in that file.');
    // Queue all synced keys before any asynchronous work or page reload.
    let result;
    if (nx && typeof nx.restore === 'function') {
      result = await nx.restore(syncEntries, localEntries);
    } else {
      const before = new Map(Object.keys(localEntries).map(key => [key, localStorage.getItem(key)]));
      try { Object.keys(localEntries).forEach(key => localStorage.setItem(key, localEntries[key])); }
      catch (error) {
        try { for (const [key, value] of before) { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } }
        catch (rollbackError) { throw new Error('Restore failed and local rollback was incomplete; check browser storage.'); }
        throw new Error('Could not restore local settings.');
      }
      result = { queued: 0 };
    }
    restored.forEach((key) => {
      try {
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key), storageArea: localStorage }));
      } catch (error) {
        // StorageEvent is unavailable in some embedded browsers.
      }
    });
    window.dispatchEvent(new CustomEvent('nexus-backup-restored', { detail: { keys: restored } }));
    return { imported: restored.length, skipped, queued: result.queued };
  }

  window.NEXUS_BACKUP = {
    exportJSON,
    importJSON,
    keys: () => Object.keys(collectBackupData())
  };

  // ─── FIRST-PAINT RELEASE ─────────────────────────────────────────
  function runAfterInitialLayout(callback) {
    const requestFrame = window.requestAnimationFrame || ((next) => window.setTimeout(next, 16));
    const fontsReady = document.fonts && document.fonts.ready
      ? Promise.resolve(document.fonts.ready).catch(() => undefined)
      : Promise.resolve();
    const fontTimeout = new Promise((resolve) => window.setTimeout(resolve, 1200));

    Promise.race([fontsReady, fontTimeout]).then(() => {
      requestFrame(() => requestFrame(callback));
    });
  }

  // ─── SYNC STATUS ─────────────────────────────────────────────────
  function initializeSyncStatus(header) {
    const nx = window.NexusSync;
    const right = header.querySelector('.header-right');
    if (!nx || !right) return;
    const openKeySettings = () => {
      if (typeof nx.requestPassphrase === 'function') nx.requestPassphrase();
    };
    // The dashboard ships a static status button; every other page gets a
    // compact chip injected here. Both open the sync key dialog on click.
    const badge = header.querySelector('#syncStatusBadge');
    if (badge) {
      if (!badge.dataset.nxSyncBound) {
        badge.dataset.nxSyncBound = '1';
        if (badge.tagName === 'BUTTON') {
          badge.addEventListener('click', openKeySettings);
        } else {
          badge.setAttribute('role', 'button');
          badge.setAttribute('tabindex', '0');
          badge.addEventListener('click', openKeySettings);
          badge.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openKeySettings(); }
          });
        }
      }
      return;
    }
    if (header.querySelector('.nx-sync-chip')) return;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.id = 'nxSyncChip';
    chip.className = 'nx-sync-chip';
    chip.addEventListener('click', openKeySettings);
    const themeDropdown = right.querySelector('[data-theme-control]');
    if (themeDropdown) right.insertBefore(chip, themeDropdown); else right.appendChild(chip);
    const labels = { synced: 'Sync: connected', offline: 'Sync: offline', pending: 'Sync: syncing', locked: 'Sync: needs key' };
    const render = () => {
      const status = typeof nx.getStatus === 'function' ? nx.getStatus() : 'offline';
      const wrong = status === 'locked' && typeof nx.getKeyState === 'function' && nx.getKeyState() === 'rejected';
      const label = wrong ? 'Sync: wrong key' : (labels[status] || labels.offline);
      chip.dataset.syncState = wrong ? 'rejected' : status;
      chip.textContent = label;
      chip.setAttribute('aria-label', label + '. Open sync key settings.');
      chip.title = label;
    };
    render();
    if (typeof nx.onStatusChange === 'function') nx.onStatusChange(render);
  }

  // ─── BOOT ────────────────────────────────────────────────────────
  function initializeHeader() {
    const header = document.querySelector('.navbar[data-navbar]');
    if (!header) return;

    const links = Array.from(header.querySelectorAll('[data-route]'));
    const themeControl = header.querySelector('[data-theme-control]');
    const themeButton = header.querySelector('[data-theme-button]');
    const themeMenu = header.querySelector('[data-theme-menu]');
    const refreshRoute = () => setActiveRoute(links, getActiveRoute());

    refreshRoute();
    initializeThemeMenu(themeControl, themeButton, themeMenu);
    initializeSyncStatus(header);
    initializeLocalLinks(links, (route) => setActiveRoute(links, route));
    window.addEventListener('hashchange', refreshRoute);

    runAfterInitialLayout(() => {
      refreshRoute();
      document.documentElement.classList.remove('js-loading');
    });
  }

  registerServiceWorker();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeHeader, { once: true });
  } else {
    initializeHeader();
  }
})();
