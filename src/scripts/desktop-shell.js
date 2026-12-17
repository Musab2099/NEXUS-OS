// NEXUS desktop shell (>= 1024px).
// The shared header stays the single source of navigation; on desktop this
// module turns it into a persistent left rail, adds a collapse toggle and
// remembers that choice. Nothing here runs below 1024px, where the header
// keeps its existing mobile/tablet behaviour.
(function initializeDesktopShell() {
  'use strict';

  // Init guard: a second copy of this file must not wire the shell twice.
  if (window.NexusDesktopShell) return;

  var RAIL_KEY = 'nexus_desktop_rail';
  var DESKTOP_QUERY = '(min-width: 1024px)';
  var html = document.documentElement;
  var media = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null;
  var toggleButton = null;
  var initialized = false;
  var listenersBound = false;

  function readRailState() {
    try {
      return window.localStorage.getItem(RAIL_KEY) === 'collapsed' ? 'collapsed' : 'expanded';
    } catch (error) {
      return 'expanded';
    }
  }

  function writeRailState(state) {
    try {
      window.localStorage.setItem(RAIL_KEY, state);
    } catch (error) {
      // Private mode / storage disabled: the rail still works for this view.
    }
  }

  function paintToggle(state) {
    if (!toggleButton) return;
    var collapsed = state === 'collapsed';
    toggleButton.textContent = collapsed ? '›' : '‹';
    toggleButton.setAttribute('aria-expanded', String(!collapsed));
    toggleButton.setAttribute('aria-label', collapsed ? 'Expand navigation' : 'Collapse navigation');
    toggleButton.title = collapsed ? 'Expand navigation' : 'Collapse navigation';
  }

  function applyRailState(state) {
    html.classList.toggle('nx-rail-collapsed', state === 'collapsed');
    paintToggle(state);
  }

  function setRailState(state) {
    applyRailState(state);
    writeRailState(state);
  }

  /**
   * Wraps each module label so the collapsed rail can show a glyph while the
   * full label stays in the accessibility tree.
   */
  function labelNavLinks(header) {
    if (!header) return;
    var links = Array.prototype.slice.call(header.querySelectorAll('.nav-pill a'));
    // Goals / Gym / Grind share a first letter, so repeated initials use two
    // letters to stay distinguishable on the collapsed rail.
    var initials = {};
    links.forEach(function (link) {
      var first = (link.textContent || '').trim().charAt(0).toUpperCase();
      initials[first] = (initials[first] || 0) + 1;
    });

    links.forEach(function (link) {
      if (!link || link.dataset.nxSide === 'ready') return;
      var label = (link.textContent || '').trim();
      if (!label) return;
      var first = label.charAt(0).toUpperCase();

      var glyph = document.createElement('span');
      glyph.className = 'nx-side-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = initials[first] > 1 ? label.slice(0, 2).toUpperCase() : first;
      link.title = label;

      var text = document.createElement('span');
      text.className = 'nx-side-label';
      text.textContent = label;

      link.textContent = '';
      link.appendChild(glyph);
      link.appendChild(text);
      link.dataset.nxSide = 'ready';
    });
  }

  function buildToggle(header) {
    if (!header) return null;
    var existing = header.querySelector('.nx-rail-toggle');
    if (existing) return existing;

    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'nx-rail-toggle';
    var nav = header.querySelector('.nav-pill');
    if (nav) {
      if (!nav.id) nav.id = 'nexus-primary-nav';
      button.setAttribute('aria-controls', nav.id);
    }
    button.addEventListener('click', function () {
      setRailState(html.classList.contains('nx-rail-collapsed') ? 'expanded' : 'collapsed');
    });

    var controls = header.querySelector('.header-right');
    (controls || header).appendChild(button);
    return button;
  }

  function activate() {
    if (!media || !media.matches) {
      html.classList.remove('nx-desktop-shell');
      return;
    }
    var header = document.querySelector('.navbar[data-navbar]');
    if (!header) {
      // Headerless surfaces (offline.html) keep their own layout.
      html.classList.remove('nx-desktop-shell');
      return;
    }

    labelNavLinks(header);
    toggleButton = buildToggle(header);
    initialized = true;
    html.classList.add('nx-desktop-shell');
    applyRailState(readRailState());
  }

  function handleViewportChange() {
    if (media && media.matches) {
      activate();
    } else {
      html.classList.remove('nx-desktop-shell');
    }
  }

  function bind() {
    if (listenersBound) return;
    listenersBound = true;
    if (media) {
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', handleViewportChange);
      } else if (typeof media.addListener === 'function') {
        media.addListener(handleViewportChange);
      }
    }
    // Cross-tab sync of the rail preference.
    window.addEventListener('storage', function (event) {
      if (event && event.key === RAIL_KEY) applyRailState(readRailState());
    });
  }

  function boot() {
    bind();
    activate();
  }

  // The shell class is applied while <head> is still parsing so the rail and
  // the reserved canvas space exist before the first layout — no post-paint
  // reflow (CLS). Only the html element and storage are touched here; the
  // header itself is wired in boot() once the DOM exists.
  if (media && media.matches) {
    html.classList.add('nx-desktop-shell');
    html.classList.toggle('nx-rail-collapsed', readRailState() === 'collapsed');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.NexusDesktopShell = {
    isActive: function () {
      return html.classList.contains('nx-desktop-shell');
    },
    isCollapsed: function () {
      return html.classList.contains('nx-rail-collapsed');
    },
    toggle: function () {
      setRailState(html.classList.contains('nx-rail-collapsed') ? 'expanded' : 'collapsed');
    },
    refresh: activate,
    storageKey: RAIL_KEY,
    initialized: function () {
      return initialized;
    }
  };
})();
