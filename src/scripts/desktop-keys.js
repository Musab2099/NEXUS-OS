// NEXUS desktop keyboard shortcuts + command palette quick actions (>= 1024px).
// Everything here is desktop-only and gated by matchMedia: no shortcut is
// wired below 1024px, where the existing mobile/tablet behaviour stays intact.
(function initializeDesktopKeys() {
  'use strict';

  // Init guard: a second copy of this file must not wire shortcuts twice.
  if (window.NexusDesktopKeys) return;

  var DESKTOP_QUERY = '(min-width: 1024px)';
  var G_SEQUENCE_MS = 1500;
  var media = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null;

  // Built from the real page list in src/pages (offline.html has no shell and
  // is deliberately excluded). First key is always "g", second key is below.
  var PAGES = [
    { key: 'd', label: 'Dashboard', url: '/', keys: 'home dashboard' },
    { key: 'o', label: 'Goals', url: '/#goals-section', keys: 'goals targets' },
    { key: 'w', label: 'Wellness', url: '/health', keys: 'wellness health sleep habits' },
    { key: 'g', label: 'Gym', url: '/gym', keys: 'gym tracker strength' },
    { key: 'c', label: 'Calisthenics', url: '/skills', keys: 'calisthenics skills progressions' },
    { key: 'l', label: 'Grind Log', url: '/grind', keys: 'grind log xp' },
    { key: 'b', label: 'Brain', url: '/brain', keys: 'brain neural' },
    { key: 'f', label: 'FaceScan', url: '/facescan.html', keys: 'facescan check in' },
    { key: 't', label: 'Live Workout', url: '/live-workout.html', keys: 'live workout train' }
  ];
  var pageByKey = {};
  PAGES.forEach(function (page) { pageByKey[page.key] = page; });

  var THEME_ACTIONS = [
    { theme: 'lock-in', label: 'Carbon Ember', keys: 'carbon ember lock in dark black' },
    { theme: 'midnight', label: 'Alpine Blue', keys: 'alpine blue midnight dark default' },
    { theme: 'arctic-white', label: 'Lavender Mist', keys: 'lavender mist sandstone warm ivory arctic white light ice' }
  ];

  var html = document.documentElement;
  var sheet = null;
  var panel = null;
  var closeButton = null;
  var cheatOpen = false;
  var previousCheatFocus = null;
  var pendingGAt = 0;
  var listenersBound = false;
  var paletteCommandsRegistered = false;
  var initialized = false;

  function isDesktop() {
    return !!(media && media.matches);
  }

  function isEditable(element) {
    if (!element || element.nodeType !== 1) return false;
    var tag = element.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (element.isContentEditable) return true;
    return !!(element.closest && element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  }

  function hasDialogFocus() {
    if (document.querySelector('dialog[open]')) return true;
    var active = document.activeElement;
    if (!active || active.nodeType !== 1) return false;
    if (active.closest && active.closest('[role="dialog"], #activeWorkout')) return true;
    return false;
  }

  function isPaletteOpen() {
    var palette = window.NexusCommandPalette;
    return !!(palette && typeof palette.isOpen === 'function' && palette.isOpen());
  }

  function clearPendingG() {
    pendingGAt = 0;
  }

  function goTo(page) {
    if (!page) return;
    window.location.href = page.url;
  }

  function toggleRail() {
    if (window.NexusDesktopShell && typeof window.NexusDesktopShell.toggle === 'function') {
      window.NexusDesktopShell.toggle();
    }
  }

  // ─── Quick actions for the existing command palette ──────────────────────
  function isGymPage() {
    var path = window.location.pathname.replace(/\/+$/, '') || '/';
    return path === '/gym' || path === '/gym.html';
  }

  function buildPaletteCommands() {
    var active = function () { return isDesktop(); };
    var extra = THEME_ACTIONS.map(function (action) {
      return {
        label: 'Switch Theme: ' + action.label,
        hint: 'Appearance · ' + action.label,
        icon: '◐',
        keys: 'theme appearance switch ' + action.keys,
        needsQuery: true,
        when: active,
        run: function () {
          if (!window.NexusTheme || typeof window.NexusTheme.set !== 'function') {
            throw new Error('Theme controller is unavailable.');
          }
          window.NexusTheme.set(action.theme);
          return 'Theme · ' + action.label;
        }
      };
    });

    extra.push({
      label: 'Toggle Navigation Labels',
      hint: 'Show or hide desktop navigation labels',
      icon: '▤',
      keys: 'sidebar rail collapse expand navigation toggle',
      needsQuery: true,
      when: active,
      run: function () {
        if (!window.NexusDesktopShell || typeof window.NexusDesktopShell.toggle !== 'function') {
          throw new Error('Desktop shell is unavailable.');
        }
        window.NexusDesktopShell.toggle();
        return window.NexusDesktopShell.isCollapsed() ? 'Navigation labels hidden' : 'Navigation labels shown';
      }
    });

    if (isGymPage()) {
      extra.push({
        label: 'Start Workout Here',
        hint: 'Open the active workout panel on this page',
        icon: '▶',
        keys: 'start workout active workout session gym here',
        needsQuery: true,
        when: active,
        run: function () {
          var button = document.getElementById('startWorkout');
          if (!button) throw new Error('Start Workout is unavailable on this day.');
          button.click();
          return null;
        }
      });
    }

    return extra;
  }

  function registerPaletteCommands() {
    if (paletteCommandsRegistered) return;
    var palette = window.NexusCommandPalette;
    if (!palette || typeof palette.registerCommands !== 'function') return;
    palette.registerCommands(buildPaletteCommands());
    paletteCommandsRegistered = true;
  }

  // ─── Shortcut cheat sheet ────────────────────────────────────────────────
  function shortcutRow(label, keys) {
    return '<li><span>' + label + '</span><span class="nx-shortcuts-keys">' +
      keys.map(function (key) { return '<kbd>' + key + '</kbd>'; }).join('') +
      '</span></li>';
  }

  function ensureSheet() {
    if (sheet) return;
    sheet = document.createElement('div');
    sheet.className = 'nx-shortcuts-backdrop';
    sheet.hidden = true;
    var navRows = PAGES.map(function (page) {
      return shortcutRow(page.label, ['g', page.key]);
    }).join('');
    var actionRows = [
      shortcutRow('Open command palette', ['Ctrl', 'K']),
      shortcutRow('Toggle navigation labels', ['[']),
      shortcutRow('Show shortcuts', ['?']),
      shortcutRow('Close dialogs', ['Esc'])
    ].join('');
    sheet.innerHTML = '<section class="nx-shortcuts-panel" role="dialog" aria-modal="true" aria-labelledby="nx-shortcuts-title" tabindex="-1">' +
      '<header class="nx-shortcuts-head"><div><div class="nx-shortcuts-kicker">NEXUS DESKTOP</div><h2 id="nx-shortcuts-title">Keyboard shortcuts</h2></div>' +
      '<button class="nx-shortcuts-close" type="button" aria-label="Close shortcuts">×</button></header>' +
      '<div class="nx-shortcuts-body">' +
        '<section aria-labelledby="nx-shortcuts-nav-title"><h3 id="nx-shortcuts-nav-title">Go to</h3><ul class="nx-shortcuts-list">' + navRows + '</ul></section>' +
        '<section aria-labelledby="nx-shortcuts-actions-title"><h3 id="nx-shortcuts-actions-title">Actions</h3><ul class="nx-shortcuts-list">' + actionRows + '</ul></section>' +
      '</div></section>';
    document.body.appendChild(sheet);
    panel = sheet.querySelector('.nx-shortcuts-panel');
    closeButton = sheet.querySelector('.nx-shortcuts-close');
    closeButton.addEventListener('click', closeShortcuts);
    sheet.addEventListener('click', function (event) {
      if (event.target === sheet) closeShortcuts();
    });
  }

  function openShortcuts() {
    if (!isDesktop()) return;
    ensureSheet();
    if (cheatOpen) return;
    previousCheatFocus = document.activeElement;
    cheatOpen = true;
    clearPendingG();
    sheet.hidden = false;
    sheet.classList.add('is-open');
    if (closeButton && typeof closeButton.focus === 'function') closeButton.focus({ preventScroll: true });
  }

  function closeShortcuts() {
    if (!cheatOpen) return;
    cheatOpen = false;
    if (sheet) {
      sheet.classList.remove('is-open');
      sheet.hidden = true;
    }
    if (previousCheatFocus && previousCheatFocus.isConnected && typeof previousCheatFocus.focus === 'function') {
      previousCheatFocus.focus({ preventScroll: true });
    }
    previousCheatFocus = null;
  }

  function trapSheetFocus(event) {
    if (!panel) return;
    var controls = Array.prototype.slice.call(panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter(function (el) { return !el.disabled && el.getClientRects().length; });
    if (!controls.length) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }
    var index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) {
      event.preventDefault();
      controls[controls.length - 1].focus();
    } else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) {
      event.preventDefault();
      controls[0].focus();
    }
  }

  // ─── Key handling ────────────────────────────────────────────────────────
  function handleKeydown(event) {
    if (!isDesktop() || event.defaultPrevented || event.isComposing) return;

    if (cheatOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeShortcuts();
      } else if (event.key === 'Tab') {
        trapSheetFocus(event);
      } else if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        closeShortcuts();
      }
      return;
    }

    // The palette owns every key while it is open (Cmd/Ctrl+K, Esc, arrows).
    if (isPaletteOpen()) return;

    // Modifier combinations belong to the browser and the palette (Cmd/Ctrl+K).
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditable(document.activeElement)) return;
    if (hasDialogFocus()) return;
    if (event.repeat) return;

    if (event.key === '?' || (event.shiftKey && event.code === 'Slash')) {
      event.preventDefault();
      openShortcuts();
      return;
    }

    if (event.key === '[' || event.code === 'BracketLeft') {
      if (event.shiftKey) return;
      event.preventDefault();
      clearPendingG();
      toggleRail();
      return;
    }

    var key = (event.key || '').toLowerCase();
    if (key === 'g' && !event.shiftKey) {
      pendingGAt = Date.now();
      return;
    }

    if (pendingGAt) {
      if (Date.now() - pendingGAt > G_SEQUENCE_MS) {
        clearPendingG();
        return;
      }
      var page = pageByKey[key];
      clearPendingG();
      if (page) {
        event.preventDefault();
        goTo(page);
      }
    }
  }

  function handleViewportChange() {
    if (!isDesktop()) {
      clearPendingG();
      closeShortcuts();
      return;
    }
    activate();
  }

  function activate() {
    if (!isDesktop()) return;
    ensureSheet();
    registerPaletteCommands();
    initialized = true;
  }

  function bind() {
    if (listenersBound) return;
    listenersBound = true;
    document.addEventListener('keydown', handleKeydown);
    if (media) {
      if (typeof media.addEventListener === 'function') media.addEventListener('change', handleViewportChange);
      else if (typeof media.addListener === 'function') media.addListener(handleViewportChange);
    }
  }

  function boot() {
    bind();
    activate();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.NexusDesktopKeys = {
    isActive: function () { return isDesktop(); },
    pages: PAGES,
    isShortcutsOpen: function () { return cheatOpen; },
    openShortcuts: openShortcuts,
    closeShortcuts: closeShortcuts,
    initialized: function () { return initialized; }
  };
})();
