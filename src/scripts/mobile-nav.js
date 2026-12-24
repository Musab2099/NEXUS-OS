// NEXUS mobile navigation (<= 1023px).
// The static header already renders the slim top bar, the bottom tab bar and
// the More button with CSS only. This module only enhances them: it moves the
// secondary links into the More sheet, adds the two secondary surfaces that
// are not in the primary nav (FaceScan, Live Workout), and wires the sheet's
// focus trap, Escape close, focus return and the soft-keyboard hide rule.
(function initializeMobileNav() {
  'use strict';

  if (window.NexusMobileNav) return;

  var MOBILE_QUERY = '(max-width: 1023px)';
  var media = typeof window.matchMedia === 'function' ? window.matchMedia(MOBILE_QUERY) : null;
  var header = null;
  var nav = null;
  var moreButton = null;
  var blurTimer = null;
  var backdrop = null;
  var sheet = null;
  var sheetNav = null;
  var closeButton = null;
  var moved = []; // { link, parent, next }
  var extraLinks = [];
  var open = false;
  var previousFocus = null;
  var listenersBound = false;
  var editableActive = false;

  var SECONDARY_ROUTES = ['goals', 'wellness', 'calisthenics'];
  var EXTRA_PAGES = [
    { href: '/facescan.html', label: 'FaceScan', icon: 'nx-i-facescan', match: ['/facescan.html', '/facescan'], key: 'facescan' },
    { href: '/live-workout.html', label: 'Live Workout', icon: 'nx-i-workout', match: ['/live-workout.html', '/live-workout'], key: 'live-workout' }
  ];

  function isMobile() {
    return !!(media && media.matches);
  }

  function currentPath() {
    return window.location.pathname.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  }

  function currentRoute() {
    var path = currentPath();
    var map = {
      '/': 'home', '/index.html': 'home', '/index': 'home',
      '/health': 'wellness', '/health.html': 'wellness',
      '/gym': 'gym', '/gym.html': 'gym',
      '/skills': 'calisthenics', '/progression-tab.html': 'calisthenics',
      '/grind': 'grind', '/grind-log.html': 'grind',
      '/brain': 'brain', '/brain.html': 'brain',
      '/facescan.html': 'facescan', '/facescan': 'facescan',
      '/live-workout.html': 'live-workout', '/live-workout': 'live-workout'
    };
    if (path === '/' || path === '/index.html' || path === '/index') {
      if (window.location.hash === '#goals-section') return 'goals';
    }
    return map[path] || 'home';
  }

  function isSecondaryRoute(route) {
    return SECONDARY_ROUTES.indexOf(route) !== -1;
  }

  function focusableIn(root) {
    return Array.prototype.slice.call(root.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter(function (el) { return el.getClientRects().length > 0; });
  }

  function setCurrent(el, active) {
    if (!el) return;
    el.classList.toggle('active', active);
    el.classList.toggle('is-active', active);
    if (el.tagName === 'A' || el.tagName === 'BUTTON') {
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    }
  }

  // Keeps exactly one active marker per breakpoint: on mobile the More tab
  // lights up when the current page lives inside the sheet, and the matching
  // sheet row gets aria-current="page".
  function syncActive() {
    if (!nav) return;
    var route = currentRoute();
    var secondary = isSecondaryRoute(route);
    var inMore = secondary || route === 'facescan' || route === 'live-workout';

    if (isMobile()) {
      nav.querySelectorAll('.nav-link[data-route]').forEach(function (link) {
        setCurrent(link, link.getAttribute('data-route') === route);
      });
      if (moreButton) setCurrent(moreButton, inMore);
    } else if (moreButton) {
      setCurrent(moreButton, false);
    }

    if (sheetNav) {
      sheetNav.querySelectorAll('[data-more-route]').forEach(function (item) {
        setCurrent(item, isMobile() && item.getAttribute('data-more-route') === route);
      });
    }
  }

  function linkMarkup(href, label, icon, key) {
    var a = document.createElement('a');
    a.className = 'nx-more-link';
    a.href = href;
    a.setAttribute('data-more-route', key);
    a.innerHTML = '<svg class="nx-nav-ico" aria-hidden="true" focusable="false"><use href="#' + icon + '"></use></svg><span class="nx-nav-label">' + label + '</span><svg class="nx-more-chevron" aria-hidden="true" focusable="false"><use href="#nx-i-chevron"></use></svg>';
    return a;
  }

  function originalMovedLink(route) {
    for (var i = 0; i < moved.length; i += 1) {
      if (moved[i].link.getAttribute('data-route') === route) return moved[i];
    }
    return null;
  }

  function ensureSheet() {
    if (backdrop) return;
    backdrop = document.createElement('div');
    backdrop.className = 'nx-more-backdrop';
    backdrop.hidden = true;
    sheet = document.createElement('div');
    sheet.className = 'nx-more-sheet';
    sheet.id = 'nx-more-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'nx-more-title');
    sheet.tabIndex = -1;
    sheet.innerHTML = '<div class="nx-more-head"><h2 id="nx-more-title">More</h2>' +
      '<button type="button" class="nx-more-close" aria-label="Close more menu"><svg class="nx-nav-ico" aria-hidden="true" focusable="false"><use href="#nx-i-close"></use></svg></button></div>' +
      '<nav class="nx-more-nav" aria-label="More destinations"><ul class="nx-more-list"></ul></nav>';
    backdrop.appendChild(sheet);
    document.body.appendChild(backdrop);
    sheetNav = sheet.querySelector('.nx-more-nav');
    closeButton = sheet.querySelector('.nx-more-close');

    closeButton.addEventListener('click', closeSheet);
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) closeSheet();
    });
    sheet.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a');
      if (link) closeSheet(false);
    });
  }

  function mountSecondary() {
    if (!sheetNav) return;
    var list = sheetNav.querySelector('.nx-more-list');
    moved.forEach(function (entry) {
      var li = document.createElement('li');
      li.appendChild(entry.link);
      list.appendChild(li);
    });
    // Extra pages that never lived in the primary nav.
    if (!extraLinks.length) {
      EXTRA_PAGES.forEach(function (page) {
        var a = linkMarkup(page.href, page.label, page.icon, page.key);
        a.classList.add('nav-link');
        extraLinks.push(a);
      });
    }
    // Keep declarative order: Goals, Wellness, Calisthenics, FaceScan, Live Workout.
    moved.forEach(function (entry) {
      entry.link.classList.add('nx-more-link');
      if (!entry.link.querySelector('.nx-more-chevron')) {
        var chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chevron.setAttribute('class', 'nx-more-chevron');
        chevron.setAttribute('aria-hidden', 'true');
        chevron.setAttribute('focusable', 'false');
        var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#nx-i-chevron');
        chevron.appendChild(use);
        entry.link.appendChild(chevron);
      }
    });
    extraLinks.forEach(function (a) {
      if (a.parentNode && a.parentNode.parentNode) return;
      var li = document.createElement('li');
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  function unmountSecondary() {
    if (!sheetNav) return;
    moved.forEach(function (entry) {
      if (!entry.link.parentNode) return;
      entry.link.classList.remove('nx-more-link');
      if (entry.next && entry.next.parentNode === entry.parent) entry.parent.insertBefore(entry.link, entry.next);
      else entry.parent.appendChild(entry.link);
    });
    extraLinks.forEach(function (a) {
      if (a.parentNode && a.parentNode.parentNode) a.parentNode.parentNode.removeChild(a.parentNode);
    });
  }

  function openSheet() {
    if (!isMobile() || !backdrop) return;
    if (open) return;
    open = true;
    previousFocus = document.activeElement;
    backdrop.hidden = false;
    backdrop.classList.add('is-open');
    if (moreButton) moreButton.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('nx-more-open');
    var first = closeButton || focusableIn(sheet)[0] || sheet;
    try { first.focus({ preventScroll: true }); } catch (error) { first.focus(); }
  }

  function closeSheet(restoreFocus) {
    if (!open) return;
    open = false;
    if (backdrop) {
      backdrop.classList.remove('is-open');
      backdrop.hidden = true;
    }
    if (moreButton) moreButton.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('nx-more-open');
    if (restoreFocus !== false && previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    } else if (restoreFocus !== false && moreButton) {
      moreButton.focus({ preventScroll: true });
    }
    previousFocus = null;
  }

  function trapFocus(event) {
    if (!sheet) return;
    var controls = focusableIn(sheet);
    if (!controls.length) {
      event.preventDefault();
      sheet.focus({ preventScroll: true });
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

  function isEditable(element) {
    if (!element || element.nodeType !== 1) return false;
    var tag = element.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (element.isContentEditable) return true;
    return !!(element.closest && element.closest('input, textarea, select, [contenteditable=""]'));
  }

  function setEditing(editing) {
    if (editing === editableActive) return;
    editableActive = editing;
    document.documentElement.classList.toggle('nx-nav-editing', editing && isMobile());
    if (editing && open) closeSheet(false);
  }

  function bind() {
    if (listenersBound) return;
    listenersBound = true;

    if (media) {
      var onChange = function () { syncLayout(); };
      if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
      else if (typeof media.addListener === 'function') media.addListener(onChange);
    }

    window.addEventListener('hashchange', syncActive);
    window.addEventListener('nexus:route-change', syncActive);

    document.addEventListener('focusin', function (event) {
      if (!isMobile()) return;
      if (blurTimer) { window.clearTimeout(blurTimer); blurTimer = null; }
      setEditing(isEditable(event.target));
    });
    document.addEventListener('focusout', function () {
      if (!isMobile()) return;
      if (blurTimer) window.clearTimeout(blurTimer);
      // Small delay so a tap on a button while a field is focused finishes
      // before the tab bar slides back (mousedown blurs the field first).
      blurTimer = window.setTimeout(function () {
        blurTimer = null;
        setEditing(isEditable(document.activeElement));
      }, 180);
    });

    document.addEventListener('keydown', function (event) {
      if (!open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSheet();
      } else if (event.key === 'Tab') {
        trapFocus(event);
      }
    });
  }

  function syncLayout() {
    if (!nav) return;
    if (isMobile()) {
      ensureSheet();
      mountSecondary();
    } else {
      if (open) closeSheet(false);
      unmountSecondary();
      setEditing(false);
    }
    syncActive();
  }

  function boot() {
    header = document.querySelector('.navbar[data-navbar]');
    if (!header) return;
    nav = header.querySelector('.nav-pill');
    moreButton = header.querySelector('[data-nav-more]');
    if (!nav || !moreButton) return;

    var secondaryLinks = nav.querySelectorAll('.nav-link[data-route]');
    secondaryLinks.forEach(function (link) {
      var route = link.getAttribute('data-route');
      if (route === 'goals' || route === 'wellness' || route === 'calisthenics') {
        moved.push({ link: link, parent: link.parentNode, next: link.nextSibling });
      }
    });

    bind();
    ensureSheet();
    moreButton.addEventListener('click', function () {
      if (open) closeSheet();
      else openSheet();
    });
    syncLayout();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.NexusMobileNav = {
    sync: syncActive,
    open: openSheet,
    close: closeSheet,
    isOpen: function () { return open; },
    isMobile: isMobile
  };
})();
