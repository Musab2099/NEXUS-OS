(function initializeDesktopShell() {
  'use strict';
  if (window.NexusDesktopShell) return;
  var html = document.documentElement;
  var media = window.matchMedia('(min-width: 1024px)');
  var key = 'nexus_top_navigation_compact';
  function compactPreference() {
    try { return localStorage.getItem(key) === '1'; } catch (error) { return false; }
  }
  function applyCompact(compact) {
    html.classList.toggle('nx-nav-compact', compact && media.matches);
  }
  function activate() {
    var active = media.matches && (document.readyState === 'loading' || !!document.querySelector('.navbar[data-navbar]'));
    html.classList.toggle('nx-desktop-shell', active);
    html.classList.remove('nx-rail-collapsed', 'nx-rail-expanded', 'nx-rail-interactive');
    applyCompact(active && compactPreference());
  }
  function toggle() {
    if (!media.matches) return;
    var compact = !html.classList.contains('nx-nav-compact');
    applyCompact(compact);
    try { localStorage.setItem(key, compact ? '1' : '0'); } catch (error) {}
  }
  activate();
  if (media.addEventListener) media.addEventListener('change', activate);
  else if (media.addListener) media.addListener(activate);
  window.addEventListener('storage', function (event) { if (event.key === key || event.key === null) activate(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', activate, { once: true });
  window.NexusDesktopShell = {
    isActive: function () { return html.classList.contains('nx-desktop-shell'); },
    isCollapsed: function () { return html.classList.contains('nx-nav-compact'); },
    toggle: toggle, refresh: activate, storageKey: key,
    initialized: function () { return document.readyState !== 'loading'; }
  };
})();
