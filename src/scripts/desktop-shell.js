// NEXUS desktop shell (>= 1024px).
// The shared header stays the single source of navigation; on desktop this
// module turns it into a persistent left rail, adds a collapse toggle and
// remembers that choice. Nothing here runs below 1024px, where the header
// uses the slim top bar + bottom tab bar instead.
//
// Rail width default: 1024–1279px starts collapsed, >= 1280px starts expanded.
// A stored nexus_desktop_rail value ('collapsed' | 'expanded') always wins.
(function initializeDesktopShell() {
  'use strict';

  // Init guard: a second copy of this file must not wire the shell twice.
  if (window.NexusDesktopShell) return;

  var RAIL_KEY = 'nexus_desktop_rail';
  var DESKTOP_QUERY = '(min-width: 1024px)';
  var WIDE_QUERY = '(min-width: 1280px)';
  var html = document.documentElement;
  var media = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null;
  var wideMedia = typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null;
  var toggleButton = null;
  var initialized = false;
  var listenersBound = false;

  function readStoredRailState() {
    try {
      var value = window.localStorage.getItem(RAIL_KEY);
      return value === 'collapsed' || value === 'expanded' ? value : null;
    } catch (error) {
      return null;
    }
  }

  function defaultRailState() {
    return wideMedia && wideMedia.matches ? 'expanded' : 'collapsed';
  }

  function resolvedRailState() {
    return readStoredRailState() || defaultRailState();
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
    var label = collapsed ? 'Expand navigation' : 'Collapse navigation';
    toggleButton.setAttribute('aria-expanded', String(!collapsed));
    toggleButton.setAttribute('aria-label', label);
    toggleButton.setAttribute('title', label);
    var text = toggleButton.querySelector('.nx-rail-toggle-label');
    if (text) text.textContent = collapsed ? 'Expand' : 'Collapse';
    toggleButton.classList.toggle('is-collapsed', collapsed);
  }

  function applyRailState(state) {
    html.classList.toggle('nx-rail-collapsed', state === 'collapsed');
    html.classList.toggle('nx-rail-expanded', state === 'expanded');
    paintToggle(state);
  }

  function setRailState(state) {
    applyRailState(state);
    writeRailState(state);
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
    button.innerHTML = '<svg class="nx-rail-toggle-ico" aria-hidden="true" focusable="false"><use href="#nx-i-chevron"></use></svg><span class="nx-rail-toggle-label">Collapse</span>';
    button.addEventListener('click', function () {
      setRailState(html.classList.contains('nx-rail-collapsed') ? 'expanded' : 'collapsed');
    });

    var controls = header.querySelector('.header-right');
    if (controls) controls.appendChild(button);
    else header.appendChild(button);
    return button;
  }

  function deactivate() {
    html.classList.remove('nx-desktop-shell', 'nx-rail-collapsed', 'nx-rail-expanded');
    var header = document.querySelector('.navbar[data-navbar]');
    if (header) {
      var toggles = header.querySelectorAll('.nx-rail-toggle');
      for (var i = 0; i < toggles.length; i += 1) {
        if (toggles[i].parentNode) toggles[i].parentNode.removeChild(toggles[i]);
      }
    }
    toggleButton = null;
  }

  function activate() {
    if (!media || !media.matches) {
      deactivate();
      return;
    }
    var header = document.querySelector('.navbar[data-navbar]');
    if (!header) {
      // Headerless surfaces (offline.html) keep their own layout.
      deactivate();
      return;
    }

    toggleButton = buildToggle(header);
    initialized = true;
    html.classList.add('nx-desktop-shell');
    applyRailState(resolvedRailState());
  }

  function handleViewportChange() {
    if (media && media.matches) {
      activate();
    } else {
      deactivate();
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
    if (wideMedia) {
      if (typeof wideMedia.addEventListener === 'function') {
        wideMedia.addEventListener('change', handleViewportChange);
      } else if (typeof wideMedia.addListener === 'function') {
        wideMedia.addListener(handleViewportChange);
      }
    }
    // Cross-tab sync of the rail preference.
    window.addEventListener('storage', function (event) {
      if (!media || !media.matches || !html.classList.contains('nx-desktop-shell')) return;
      if (event && event.key === RAIL_KEY) applyRailState(resolvedRailState());
      if (event && event.key === null) applyRailState(resolvedRailState());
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
    var headState = resolvedRailState();
    html.classList.toggle('nx-rail-collapsed', headState === 'collapsed');
    html.classList.toggle('nx-rail-expanded', headState === 'expanded');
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
