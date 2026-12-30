#!/usr/bin/env node
// =============================================================
// NEXUS static asset build. Server credentials are runtime-only Vercel env vars
// and are never read or injected into browser assets.
// =============================================================
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

// Explicit root/standalone files to copy to dist
const ROOT_PASSTHROUGH = [
  'sw.js',
];

// Pages are kept under /src/pages for backwards compatibility with existing
// links/tests, and also copied to the dist root so static hosts such as
// `npx serve dist` can resolve normal /health.html-style URLs.
const ROOT_PAGE_FILES = [
  'index.html',
  'health.html',
  'gym.html',
  'progression-tab.html',
  'facescan.html',
  'live-workout.html',
  'brain.html',
  'offline.html',
];

// Directory aliases keep clean module URLs working on both Vercel and plain
// static servers. Vercel handles these through vercel.json rewrites, while
// static servers resolve the nested index.html files directly.
const CLEAN_ROUTE_ALIASES = {
  skills: 'progression-tab.html',
  brain: 'brain.html',
};

// Directories whose entire contents are copied to dist
const PASSTHROUGH_DIRS = [
  'src',
  'modules',
  'public',
];

function ensureClean(dir) {
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.error(`[build] Error cleaning directory ${dir}:`, err);
    throw err;
  }
}

function copyFileSafe(src, dest) {
  try {
    const destDir = path.dirname(dest);
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(src, dest);
  } catch (err) {
    console.error(`[build] Error copying ${src} -> ${dest}:`, err);
    throw err;
  }
}

function copyDirRecursive(srcDir, destDir, ignoreRelPaths = new Set()) {
  if (!fs.existsSync(srcDir)) return;

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const relFromRoot = path.relative(ROOT, srcPath).replace(/\\/g, '/');

    if (ignoreRelPaths.has(relFromRoot)) {
      continue;
    }
    if (relFromRoot.split('/').includes('node_modules')) {
      continue;
    }

    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, ignoreRelPaths);
    } else if (entry.isFile()) {
      copyFileSafe(srcPath, destPath);
    }
  }
}

function copyAllAssets() {
  // 1. Copy root passthrough files if present
  for (const rel of ROOT_PASSTHROUGH) {
    const src = path.join(ROOT, rel);
    if (fs.existsSync(src)) {
      const dest = path.join(DIST, rel);
      copyFileSafe(src, dest);
    }
  }

  // 2. Copy directories recursively
  for (const dir of PASSTHROUGH_DIRS) {
    const srcDir = path.join(ROOT, dir);
    const destDir = path.join(DIST, dir);
    const ignored = dir === 'modules' ? new Set(['modules/brain/tests']) : new Set();
    copyDirRecursive(srcDir, destDir, ignored);
  }

  // 3. Also expose the runtime asset directories at the dist root. The
  // source tree remains available under /src for compatibility, while the
  // root aliases are what the deployable HTML loads.
  copyDirRecursive(path.join(ROOT, 'src/scripts'), path.join(DIST, 'scripts'));
  copyDirRecursive(path.join(ROOT, 'src/styles'), path.join(DIST, 'styles'));
  copyDirRecursive(path.join(ROOT, 'src/data'), path.join(DIST, 'data'));
  copyDirRecursive(path.join(ROOT, 'public'), DIST);

  // 4. Also expose each page at the dist root. This is required for plain
  // static servers, which do not understand Vercel's rewrite rules.
  for (const file of ROOT_PAGE_FILES) {
    const src = path.join(ROOT, 'src/pages', file);
    if (fs.existsSync(src)) {
      copyFileSafe(src, path.join(DIST, file));
    }
  }

  // 5. Add directory index aliases for clean routes. This also lets the
  // local static test server serve /grind and /skills without Vercel rewrites.
  for (const [route, page] of Object.entries(CLEAN_ROUTE_ALIASES)) {
    const pagePath = path.join(DIST, page);
    if (fs.existsSync(pagePath)) {
      copyFileSafe(pagePath, path.join(DIST, route, 'index.html'));
    }
  }

  // 5b. Removed routes redirect to the dashboard so installed PWAs and old
  // bookmarks never land on the removed Grind Log page.
  const REMOVED_ROUTE_REDIRECTS = [
    ['grind/index.html', '/'],
    ['grind-log.html', '/'],
  ];
  for (const [relativePath, target] of REMOVED_ROUTE_REDIRECTS) {
    const dest = path.join(DIST, relativePath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="robots" content="noindex">\n  <meta http-equiv="refresh" content="0;url=' + target + '">\n  <title>Redirecting · NEXUS</title>\n  <script>window.location.replace(' + JSON.stringify(target) + ');</script>\n</head>\n<body>\n  <p><a href="' + target + '">Continue to NEXUS</a></p>\n</body>\n</html>\n');
  }

  // 6. Special case for manifest.json (source is in src/data, dest is root)
  const manifestSrc = path.join(ROOT, 'src/data/manifest.json');
  if (fs.existsSync(manifestSrc)) {
    copyFileSafe(manifestSrc, path.join(DIST, 'manifest.json'));
  }
}

// One source of truth for the navigation icon sprite. Every shell page gets the
// same inline <symbol> set injected into its HTML so icons render before any
// JavaScript runs; no page carries a hand-pasted copy of the sprite.
const ICON_SPRITE = path.join(ROOT, 'src/assets/nx-icons.svg');

function injectIconSprite() {
  if (!fs.existsSync(ICON_SPRITE)) return;
  const sprite = fs.readFileSync(ICON_SPRITE, 'utf8').trim();
  const pages = [
    ...ROOT_PAGE_FILES.map(file => path.join(DIST, file)),
    ...Object.keys(CLEAN_ROUTE_ALIASES).map(route => path.join(DIST, route, 'index.html')),
  ];
  for (const page of pages) {
    if (!fs.existsSync(page)) continue;
    let html = fs.readFileSync(page, 'utf8');
    if (!html.includes('data-navbar') || html.includes('data-nx-sprite')) continue;
    const bodyTag = /<body\b[^>]*>/i.exec(html);
    if (!bodyTag) continue;
    const at = bodyTag.index + bodyTag[0].length;
    html = html.slice(0, at) + '\n  <!-- NEXUS icon sprite (source: src/assets/nx-icons.svg) -->\n  ' + sprite + '\n' + html.slice(at);
    fs.writeFileSync(page, html);
  }
}

// Head-time desktop rail bootstrap. Inline so the rail state (stored choice, or
// the 1024-1279 collapsed / >=1280 expanded default) is on <html> before first
// layout even when external scripts are delayed or throttled.
const RAIL_BOOTSTRAP = `<script id="nx-rail-bootstrap">
(function () {
  try {
    var h = document.documentElement, m = window.matchMedia;
    if (!m || !m('(min-width: 1024px)').matches) return;
    var s = null;
    try { s = window.localStorage.getItem('nexus_desktop_rail'); } catch (e) {}
    var state = (s === 'collapsed' || s === 'expanded') ? s : 'collapsed';
    h.classList.add('nx-desktop-shell');
    h.classList.toggle('nx-rail-collapsed', state === 'collapsed');
    h.classList.toggle('nx-rail-expanded', state === 'expanded');
  } catch (e) {}
})();
</script>`;

function injectRailBootstrap() {
  const pages = [
    ...ROOT_PAGE_FILES.map(file => path.join(DIST, file)),
    ...Object.keys(CLEAN_ROUTE_ALIASES).map(route => path.join(DIST, route, 'index.html')),
  ];
  for (const page of pages) {
    if (!fs.existsSync(page)) continue;
    let html = fs.readFileSync(page, 'utf8');
    if (!html.includes('data-navbar') || html.includes('nx-rail-bootstrap')) continue;
    if (html.indexOf('</head>') === -1) continue;
    html = html.replace(/<\/head>/i, RAIL_BOOTSTRAP + '\n</head>');
    fs.writeFileSync(page, html);
  }
}

function createRootEntry() {
  try {
    const source = path.join(ROOT, 'src/pages/index.html');
    const destination = path.join(DIST, 'index.html');
    if (!fs.existsSync(source)) {
      throw new Error(`Missing root page source: ${source}`);
    }
    // Serve the dashboard directly at /. A client-side/meta redirect to
    // /src/pages/index.html caused 404s on static servers and broke refreshes.
    copyFileSafe(source, destination);
  } catch (err) {
    console.error('[build] Error creating root index.html:', err);
    throw err;
  }
}

function shippedFiles(directory = DIST) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? shippedFiles(file) : [file];
  }).sort();
}

function validateReferences(files) {
  const origin = 'https://nexus.build';
  function check(reference, file) {
    if (!reference || /^(?:data:|blob:|mailto:|tel:|javascript:|#)/i.test(reference)) return;
    const base = new URL('/' + path.relative(DIST, file).replace(/\\/g, '/'), origin);
    const url = new URL(reference, base);
    if (url.origin !== origin) return;
    const target = path.join(DIST, decodeURIComponent(url.pathname));
    const candidates = [target, target + '.html', path.join(target, 'index.html')];
    if (!candidates.some(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile())) {
      throw new Error(`Missing shipped reference ${reference} in ${path.relative(DIST, file)}`);
    }
  }
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.html')) {
      for (const match of text.matchAll(/\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi)) check(match[1], file);
      for (const match of text.matchAll(/\bsrcset\s*=\s*["']([^"']+)["']/gi)) {
        for (const item of match[1].split(',')) check(item.trim().split(/\s+/)[0], file);
      }
    }
    if (/\.(?:html|css)$/.test(file)) {
      for (const match of text.matchAll(/url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi)) check(match[1], file);
      for (const match of text.matchAll(/@import\s+["']([^"']+)["']/gi)) check(match[1], file);
    }
    if (path.basename(file) === 'manifest.json') {
      const manifest = JSON.parse(text);
      for (const icon of manifest.icons || []) check(icon.src, file);
      check(manifest.start_url, file);
    }
  }
}

// ── Credential leak guard ────────────────────────────────────────────────────
// Server credentials are runtime-only (Vercel env + /api/state). Nothing in the
// browser bundle may carry a key value, a service-role name or a JWT. The client
// is only allowed to send the header NAME X-Nexus-Key with the user's passphrase.
const BINARY_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf']);
const SECRET_PATTERNS = [
  { label: 'env name NEXUS_SECRET', regex: /NEXUS_SECRET/ },
  { label: 'env name SUPABASE_SERVICE_ROLE_KEY', regex: /SUPABASE_SERVICE_ROLE_KEY/ },
  { label: 'service_role', regex: /service_role/i },
  { label: 'Supabase secret key', regex: /\bsb_secret_[A-Za-z0-9_-]{8,}/ },
  { label: 'JWT', regex: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { label: 'hardcoded apikey', regex: /\bapikey\s*[:=]\s*['"][^'"]{8,}['"]/i },
  { label: 'hardcoded bearer token', regex: /Authorization\s*:\s*['"]Bearer\s+[^'"]{8,}/i },
];

function assertNoShippedSecrets(files) {
  const envValues = ['NEXUS_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_KEY', 'SUPABASE_ANON_KEY']
    .map(name => process.env[name]).filter(value => typeof value === 'string' && value.length >= 8);
  for (const file of files) {
    if (BINARY_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
    const text = fs.readFileSync(file, 'utf8');
    const relative = path.relative(DIST, file).replace(/\\/g, '/');
    for (const { label, regex } of SECRET_PATTERNS) {
      if (regex.test(text)) throw new Error(`Credential leak: ${label} in shipped file ${relative}`);
    }
    for (const value of envValues) {
      if (text.includes(value)) throw new Error(`Credential leak: build env value for a sync secret appears in ${relative}`);
    }
  }
  console.log('✓ no server credentials in shipped files');
}

// Install screenshots ship in dist/ and stay in the manifest, but the service
// worker does not precache them: they are only used by the install prompt.
const PRECACHE_EXCLUDED_NAMES = new Set([
  'screenshot-dashboard-wide.png',
  'screenshot-gym-wide.png',
]);
// The removed Grind Log route redirect stubs are served online, but the
// service worker never precaches any Grind page or Grind redirect entry.
const PRECACHE_EXCLUDED_PATHS = new Set([
  'grind/index.html',
  'grind-log.html',
]);

function generateServiceWorker() {
  const files = shippedFiles().filter(file => {
    const relative = path.relative(DIST, file).replace(/\\/g, '/');
    return relative !== 'sw.js' &&
      !PRECACHE_EXCLUDED_NAMES.has(path.basename(file)) &&
      !PRECACHE_EXCLUDED_PATHS.has(relative);
  });
  validateReferences(files);
  assertNoShippedSecrets(files);
  const template = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const hash = crypto.createHash('sha256').update(template);
  for (const file of files) {
    hash.update(path.relative(DIST, file).replace(/\\/g, '/'));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  const cacheName = 'nexus-' + hash.digest('hex').slice(0, 20);
  const urls = files.map(file => '/' + path.relative(DIST, file).replace(/\\/g, '/'));
  const source = template.replace('__NEXUS_CACHE_NAME__', cacheName).replace('__NEXUS_PRECACHE_FILES__', JSON.stringify(urls, null, 2));
  fs.writeFileSync(path.join(DIST, 'sw.js'), source);
  console.log(`✓ ${cacheName}: precaching ${urls.length} shipped files`);
}

function main() {
  try {
    console.log('ℹ Sync uses /api/state; server credentials are configured at runtime.');

    // Prepare clean output directory
    ensureClean(DIST);

    // Copy all static assets into dist/
    copyAllAssets();

    // Create the root dashboard entry point.
    createRootEntry();
    injectIconSprite();
    injectRailBootstrap();
    generateServiceWorker();

    console.log('✓ build complete → dist/');
  } catch (err) {
    console.error('✗ Build failed with error:', err.message || err);
    process.exit(1);
  }
}

main();
