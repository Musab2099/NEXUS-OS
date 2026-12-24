import { brainStore, REGION_META } from './brain-store.js';

const TAU = Math.PI * 2;
const REGION_LAYOUT = {
  focus: { x: -0.25, y: -0.22, z: 0.22, rx: 0.43, ry: 0.43, angle: -2.15 },
  body: { x: 0.26, y: -0.22, z: 0.22, rx: 0.43, ry: 0.43, angle: -0.98 },
  people: { x: 0.32, y: 0.16, z: 0.12, rx: 0.48, ry: 0.38, angle: -0.12 },
  create: { x: -0.30, y: 0.16, z: 0.12, rx: 0.48, ry: 0.38, angle: Math.PI + 0.12 },
  habits: { x: 0, y: 0.36, z: -0.08, rx: 0.35, ry: 0.31, angle: Math.PI / 2 }
};

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function easeLevel(current, target, elapsedMs) {
  return current + (target - current) * (1 - Math.exp(-Math.max(0, elapsedMs) / 150));
}

export function regionAtPoint(px, py, cx, cy, rx, ry) {
  const nx = (px - cx) / rx, ny = (py - cy) / ry;
  if (nx * nx + ny * ny > 1) return null;
  return Object.entries(REGION_LAYOUT).reduce((best, [key, p]) => {
    const d = (nx - p.x) ** 2 + (ny - p.y) ** 2;
    return !best || d < best.d ? { key, d } : best;
  }, null)?.key || null;
}

function seeded(index) {
  const n = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return n - Math.floor(n);
}

// Parse any CSS color string (hex, rgb/rgba, color(srgb ...)) into [r, g, b]
function parseCssColor(value, fallback = [235, 240, 244]) {
  if (!value || typeof value !== 'string') return fallback;
  const v = value.trim();
  if (v.startsWith('#')) {
    const hex = v.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16)
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ];
    }
  }
  const rgbMatch = v.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return [
      Math.round(clamp(Number(rgbMatch[1]), 0, 255)),
      Math.round(clamp(Number(rgbMatch[2]), 0, 255)),
      Math.round(clamp(Number(rgbMatch[3]), 0, 255))
    ];
  }
  const srgbMatch = v.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (srgbMatch) {
    return [
      Math.round(clamp(Number(srgbMatch[1]) * 255, 0, 255)),
      Math.round(clamp(Number(srgbMatch[2]) * 255, 0, 255)),
      Math.round(clamp(Number(srgbMatch[3]) * 255, 0, 255))
    ];
  }
  return fallback;
}

const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(a, 0, 1).toFixed(3)})`;

function readHoloTheme(el) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;';
  el.appendChild(probe);

  const readVarColor = (varName, fallback) => {
    probe.style.color = '';
    probe.style.color = `var(${varName})`;
    const computed = getComputedStyle(probe).color;
    return parseCssColor(computed, fallback);
  };

  const theme = {
    bg: readVarColor('--holo-bg', [3, 4, 5]),
    surface: readVarColor('--holo-surface', [10, 12, 16]),
    border: readVarColor('--holo-border', [225, 229, 232]),
    text: readVarColor('--holo-text', [241, 242, 243]),
    muted: readVarColor('--holo-muted', [175, 183, 190]),
    grid: readVarColor('--holo-grid', [175, 183, 190]),
    primary: readVarColor('--holo-primary', [239, 242, 244]),
    accent: readVarColor('--holo-accent', [255, 34, 24]),
    accentSoft: readVarColor('--holo-accent-soft', [255, 72, 56])
  };
  probe.remove();
  return theme;
}

// 3D brain surface displacement for organic gyri/sulci folds
function corticalFold(x, y, z) {
  return (
    Math.sin(x * 8.2 + y * 5.4) * Math.cos(z * 6.7 - y * 3.1) * 0.048 +
    Math.sin(y * 12.0 - z * 8.5) * 0.022
  );
}

// Generate 3D point cloud: cerebral hemispheres (with longitudinal fissure), cerebellum bands, and brainstem
function makeBrainGeometry() {
  const points = [];
  const fibers = [];
  const glyphs = [];

  // 1. Cerebral hemispheres (~2350 points, shell-biased for Fresnel rim definition)
  const cerebrumCount = 2350;
  for (let i = 0; i < cerebrumCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const u = seeded(i * 3 + 1) * TAU;
    const v = Math.acos(2 * seeded(i * 3 + 2) - 1);
    const shell = seeded(i * 3 + 3);
    const radial = shell < 0.78 ? 0.80 + Math.pow(seeded(i * 7 + 11), 0.55) * 0.20 : 0.25 + seeded(i * 7 + 13) * 0.55;

    let lx = Math.sin(v) * Math.cos(u);
    let ly = Math.cos(v);
    let lz = Math.sin(v) * Math.sin(u);

    const medial = side < 0 ? Math.max(0, lx) : Math.max(0, -lx);
    lx -= side * medial * 0.62;

    let x = side * 0.34 + lx * 0.44 * radial;
    let y = -0.13 + ly * 0.53 * radial;
    let z = lz * 0.62 * radial;

    if (y > 0.18) {
      y = 0.18 + (y - 0.18) * 0.52;
    }
    const taper = 1 - Math.max(0, -y) * 0.14;
    x *= taper;

    const fold = corticalFold(x, y, z);
    x += lx * fold;
    y += ly * fold;
    z += lz * fold;

    const key = regionAtPoint(x, y, 0, 0, 1, 1);
    const isRim = radial > 0.88;
    const isFissure = Math.abs(x) < 0.085 && y < 0.28;
    points.push({
      x, y, z,
      r: isRim ? 0.55 + seeded(i + 901) * 0.85 : 0.35 + seeded(i + 901) * 0.75,
      key,
      seed: i,
      phase: seeded(i + 5001) * TAU,
      rimBias: isRim ? 1 : 0.45,
      fissure: isFissure,
      part: 'cortex'
    });
  }

  // 2. Cerebellum (~580 points arranged in distinct horizontal folia bands at lower rear/flanks)
  const bandCount = 11;
  for (let i = 0; i < 580; i++) {
    const band = i % bandCount;
    const bandT = band / (bandCount - 1);
    const side = seeded(i * 5 + 7001) < 0.5 ? -1 : 1;
    const angle = (seeded(i * 5 + 7002) - 0.5) * Math.PI * 1.15;
    const rScale = 0.72 + seeded(i * 5 + 7003) * 0.28;
    const w = 0.56 * Math.sin(bandT * Math.PI * 0.85 + 0.25) * rScale;

    const x = side * (0.07 + Math.abs(Math.sin(angle)) * w);
    const y = 0.34 + bandT * 0.34 + (seeded(i + 7100) - 0.5) * 0.014;
    const z = -0.18 - Math.cos(angle) * 0.34 * rScale;

    const key = regionAtPoint(x, y, 0, 0, 1, 1);
    points.push({
      x, y, z,
      r: 0.4 + seeded(i + 7400) * 0.75,
      key,
      seed: 4000 + i,
      phase: seeded(i + 7700) * TAU,
      rimBias: 0.75,
      fissure: false,
      part: 'cerebellum'
    });
  }

  // 3. Brainstem (~170 points tapering down)
  for (let i = 0; i < 170; i++) {
    const t = seeded(i * 4 + 8001);
    const theta = seeded(i * 4 + 8002) * TAU;
    const radius = (0.12 - t * 0.055) * (0.65 + seeded(i * 4 + 8003) * 0.35);
    const x = Math.cos(theta) * radius;
    const y = 0.54 + t * 0.37;
    const z = -0.06 + Math.sin(theta) * radius * 0.85;
    points.push({
      x, y, z,
      r: 0.35 + seeded(i + 8200) * 0.65,
      key: 'habits',
      seed: 6000 + i,
      phase: seeded(i + 8500) * TAU,
      rimBias: 0.65,
      fissure: false,
      part: 'stem'
    });
  }

  // 4. Curved 3D cortical filaments (sulci & neural fiber tracts)
  const tractCount = 240;
  for (let t = 0; t < tractCount; t++) {
    const isCerebellar = t >= 200;
    const verts = [];
    if (isCerebellar) {
      const bandT = (t - 200) / 40;
      const yBase = 0.35 + bandT * 0.32;
      const span = 0.52 * Math.sin(bandT * Math.PI * 0.85 + 0.25);
      const steps = 7;
      for (let s = 0; s < steps; s++) {
        const u = (s / (steps - 1)) * 2 - 1;
        verts.push({
          x: u * span,
          y: yBase + Math.sin(u * Math.PI) * 0.025,
          z: -0.16 - Math.cos(u * 1.2) * 0.28
        });
      }
    } else {
      const side = t % 2 === 0 ? -1 : 1;
      let u = seeded(t * 11 + 1) * TAU;
      let v = 0.22 + seeded(t * 11 + 2) * (Math.PI - 0.55);
      const du = (seeded(t * 11 + 3) - 0.5) * 0.28;
      const dv = (seeded(t * 11 + 4) - 0.5) * 0.22;
      const steps = 7 + Math.floor(seeded(t * 11 + 5) * 4);
      for (let s = 0; s < steps; s++) {
        const r = 0.91 + Math.sin(s * 0.9 + t) * 0.05;
        let lx = Math.sin(v) * Math.cos(u);
        const ly = Math.cos(v);
        const lz = Math.sin(v) * Math.sin(u);
        const medial = side < 0 ? Math.max(0, lx) : Math.max(0, -lx);
        lx -= side * medial * 0.62;
        let x = side * 0.34 + lx * 0.44 * r;
        let y = -0.13 + ly * 0.53 * r;
        let z = lz * 0.62 * r;
        if (y > 0.18) y = 0.18 + (y - 0.18) * 0.52;
        x *= 1 - Math.max(0, -y) * 0.14;
        const fold = corticalFold(x, y, z);
        verts.push({ x: x + lx * fold, y: y + ly * fold, z: z + lz * fold });
        u += du + Math.sin(s * 1.4 + t) * 0.09;
        v = clamp(v + dv + Math.cos(s * 1.2 + t) * 0.06, 0.15, Math.PI - 0.25);
      }
    }
    const mid = verts[Math.floor(verts.length / 2)];
    const key = regionAtPoint(mid.x, mid.y, 0, 0, 1, 1);
    fibers.push({
      verts,
      key,
      seed: t,
      phase: seeded(t * 17 + 99) * TAU,
      bright: seeded(t * 19 + 33) > 0.62
    });
  }

  // 5. Subtle micro-glyph telemetry specks along cortex
  const glyphChars = ['2', '4', '8', '0', '5', '9', '1', '7'];
  for (let i = 0; i < 34; i++) {
    const p = points[Math.floor(seeded(i * 31 + 17) * cerebrumCount)];
    glyphs.push({
      x: p.x,
      y: p.y,
      z: p.z,
      key: p.key,
      char: glyphChars[i % glyphChars.length],
      phase: seeded(i + 9100) * TAU
    });
  }

  // 6. Ambient drifting micro-particles
  const dust = [];
  for (let i = 0; i < 42; i++) {
    dust.push({
      x: (seeded(i * 13 + 1) - 0.5) * 2.1,
      y: (seeded(i * 13 + 2) - 0.5) * 1.9,
      z: (seeded(i * 13 + 3) - 0.5) * 1.4,
      r: 0.4 + seeded(i * 13 + 4) * 0.85,
      speed: 0.04 + seeded(i * 13 + 5) * 0.08,
      phase: seeded(i * 13 + 6) * TAU
    });
  }

  return { points, fibers, glyphs, dust };
}

const GEO = makeBrainGeometry();

function project3D(x, y, z, yaw, pitch, cx, cy, rx, ry) {
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const x1 = x * cyaw - z * syaw;
  const z1 = x * syaw + z * cyaw;
  const cpitch = Math.cos(pitch), spitch = Math.sin(pitch);
  const y2 = y * cpitch - z1 * spitch;
  const z2 = y * spitch + z1 * cpitch;
  const fov = 3.3;
  const persp = fov / (fov - z2 * 0.85);
  return {
    sx: cx + x1 * rx * persp,
    sy: cy + y2 * ry * persp,
    z: z2,
    persp
  };
}

// Export-only canvas callouts: 5 data-driven regions, fixed slot anchors, readable text.
function drawExportCallouts(ctx, theme, w, h, levels) {
  const c = ctx;
  const scale = Math.min(w * 0.43, h * 0.42);
  const cx = w * 0.49;
  const cy = h * 0.54;
  const rx = scale * 0.78;
  const ry = scale * 0.76;
  const pillW = Math.round(w * 0.278);
  const pillH = 52;
  const gap = Math.round(w * 0.026);
  const topY = Math.round(h * 0.098);
  const bottomY = h - Math.round(h * 0.176);
  const topKeys = ['focus', 'body', 'people'];
  const bottomKeys = ['create', 'habits'];
  const slots = [];
  topKeys.forEach((key, i) => {
    slots.push({ key, x: w / 2 + (i - 1) * (pillW + gap), y: topY, isTop: true });
  });
  bottomKeys.forEach((key, i) => {
    slots.push({ key, x: w / 2 + (i - 0.5) * (pillW + gap), y: bottomY, isTop: false });
  });

  const anchors = {};
  for (const meta of REGION_META) {
    const layout = REGION_LAYOUT[meta.key];
    anchors[meta.key] = { x: cx + layout.x * rx, y: cy + layout.y * ry };
  }

  c.save();
  c.lineWidth = 2;
  c.strokeStyle = rgba(theme.accent, 1);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const slot of slots) {
    const anchor = anchors[slot.key];
    const startX = slot.x;
    const startY = slot.isTop ? slot.y + pillH : slot.y;
    const elbowY = slot.isTop ? startY + 16 : startY - 16;
    c.beginPath();
    c.moveTo(startX, startY);
    c.lineTo(startX, elbowY);
    c.lineTo(anchor.x, anchor.y);
    c.stroke();
  }
  c.fillStyle = rgba(theme.accent, 1);
  for (const slot of slots) {
    const anchor = anchors[slot.key];
    c.beginPath();
    c.arc(anchor.x, anchor.y, 5.5, 0, TAU);
    c.fill();
  }

  c.textBaseline = 'middle';
  for (const slot of slots) {
    const meta = REGION_META.find((m) => m.key === slot.key);
    const label = meta ? meta.label : slot.key;
    const pct = Math.round(clamp(Number(levels[slot.key]) || 0, 0, 1) * 100);
    const x = slot.x - pillW / 2;
    const y = slot.y;
    c.beginPath();
    c.roundRect(x, y, pillW, pillH, 12);
    c.fillStyle = rgba(theme.surface, 0.96);
    c.fill();
    c.strokeStyle = rgba(theme.accent, 1);
    c.lineWidth = 2;
    c.stroke();

    c.fillStyle = rgba(theme.text, 0.98);
    c.textAlign = 'left';
    c.font = '700 26px Inter, Arial';
    c.fillText(label, x + 24, y + pillH / 2 + 1);
    c.textAlign = 'right';
    c.font = '600 24px Inter, Arial';
    c.fillText(`${pct}%`, x + pillW - 24, y + pillH / 2 + 1);
  }
  c.restore();
}

export function mountBrainHologram(containerEl, options = {}) {
  if (!containerEl) throw new TypeError('containerEl is required');
  const store = options.store || brainStore;
  const canvas = document.createElement('canvas');
  canvas.className = 'brain-hologram-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Brain hologram');
  canvas.tabIndex = 0;
  const ctx = canvas.getContext('2d');
  const mainCtx = ctx;

  if (!ctx) {
    const fallback = document.createElement('div');
    fallback.className = 'brain-hologram-fallback';
    for (const meta of REGION_META) {
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.dataset.region = meta.key;
      bar.className = 'brain-hologram-fallback-row';
      const title = document.createElement('span');
      title.textContent = meta.label;
      const value = document.createElement('span');
      value.className = 'brain-hologram-fallback-value';
      const track = document.createElement('i');
      const fill = document.createElement('b');
      fill.className = 'brain-hologram-fallback-fill';
      track.appendChild(fill);
      bar.append(title, value, track);
      bar.addEventListener('click', () => store.select(store.getState().selected === meta.key ? null : meta.key));
      fallback.appendChild(bar);
    }
    containerEl.replaceChildren(fallback);
    const syncFallback = (next) => fallback.querySelectorAll('[data-region]').forEach((row) => {
      const level = clamp(Number(next.regions[row.dataset.region]) || 0, 0, 1);
      const pct = Math.round(level * 100);
      row.querySelector('.brain-hologram-fallback-value').textContent = `${pct}%`;
      row.querySelector('.brain-hologram-fallback-fill').style.width = `${Math.max(4, pct)}%`;
      row.setAttribute('aria-pressed', String(next.selected === row.dataset.region));
    });
    syncFallback(store.getState());
    const unsubscribe = store.subscribe(syncFallback);
    return {
      destroy() { unsubscribe(); containerEl.replaceChildren(); },
      resize() {},
      exportShareImage: async () => { throw new Error('PNG export requires Canvas 2D'); }
    };
  }

  const svgNS = 'http://www.w3.org/2000/svg';
  const overlay = document.createElement('div');
  overlay.className = 'brain-holo-callouts';
  overlay.setAttribute('role', 'group');
  overlay.setAttribute('aria-label', 'Brain region callouts');
  const leaderSvg = document.createElementNS(svgNS, 'svg');
  leaderSvg.setAttribute('class', 'brain-holo-leaders');
  leaderSvg.setAttribute('aria-hidden', 'true');
  leaderSvg.setAttribute('focusable', 'false');
  const leaders = {};
  const dots = {};
  const calloutButtons = {};
  for (const meta of REGION_META) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('class', 'brain-holo-leader');
    path.setAttribute('data-region', meta.key);
    leaders[meta.key] = path;
    leaderSvg.appendChild(path);
  }
  for (const meta of REGION_META) {
    const dot = document.createElementNS(svgNS, 'circle');
    dot.setAttribute('class', 'brain-holo-leader-dot');
    dot.setAttribute('r', '3');
    dots[meta.key] = dot;
    leaderSvg.appendChild(dot);
  }
  overlay.appendChild(leaderSvg);
  for (const meta of REGION_META) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'brain-holo-callout';
    button.dataset.region = meta.key;
    button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('span');
    name.className = 'brain-callout-name';
    name.textContent = meta.label;
    const pct = document.createElement('span');
    pct.className = 'brain-callout-pct';
    pct.textContent = '0%';
    button.append(name, pct);
    button.addEventListener('click', () => store.select(store.getState().selected === meta.key ? null : meta.key));
    calloutButtons[meta.key] = button;
    overlay.appendChild(button);
  }
  containerEl.replaceChildren(canvas, overlay);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const state = store.getState();
  const targets = { ...state.regions };
  const shown = Object.fromEntries(REGION_META.map(({ key }) => [key, 0]));
  const pulses = [];
  let selected = state.selected;
  let width = 0, height = 0, raf = 0, previousTime = 0, destroyed = false;
  let intersectionRatio = 1;
  let theme = readHoloTheme(containerEl);
  const overlayQuery = window.matchMedia('(min-width: 768px)');
  let overlayVisible = overlayQuery.matches;
  let calloutGeometry = null;

  const gridLayer = document.createElement('canvas');
  const gridCtx = gridLayer.getContext('2d');
  const dpr = () => Math.min(2, window.devicePixelRatio || 1);
  const visible = () => document.visibilityState !== 'hidden' && intersectionRatio > 0;

  function syncCalloutState() {
    for (const meta of REGION_META) {
      const button = calloutButtons[meta.key];
      if (!button) continue;
      const pct = Math.round(clamp(Number(targets[meta.key]) || 0, 0, 1) * 100);
      const isSelected = meta.key === selected;
      button.querySelector('.brain-callout-pct').textContent = `${pct}%`;
      button.setAttribute('aria-pressed', String(isSelected));
      button.setAttribute('aria-label', `${meta.label} ${pct} percent${isSelected ? ', selected' : ''}`);
    }
  }

  function layoutCallouts() {
    if (!overlayVisible || !calloutGeometry) return;
    const scale = Math.min(width * 0.43, height * 0.42);
    const cx = width * 0.49;
    const cy = height * 0.54;
    const rx = scale * 0.78;
    const ry = scale * 0.76;
    for (const entry of calloutGeometry.entries) {
      const layout = REGION_LAYOUT[entry.key];
      const ax = cx + layout.x * rx;
      const ay = cy + layout.y * ry;
      const elbowY = entry.edgeY + (entry.isTop ? 12 : -12);
      leaders[entry.key].setAttribute(
        'd',
        `M ${entry.centerX.toFixed(1)} ${entry.edgeY.toFixed(1)} L ${entry.centerX.toFixed(1)} ${elbowY.toFixed(1)} L ${ax.toFixed(1)} ${ay.toFixed(1)}`
      );
      dots[entry.key].setAttribute('cx', ax.toFixed(1));
      dots[entry.key].setAttribute('cy', ay.toFixed(1));
    }
  }

  function measureCallouts() {
    if (!overlayVisible) {
      calloutGeometry = null;
      return;
    }
    const canvasRect = canvas.getBoundingClientRect();
    const entries = [];
    for (const meta of REGION_META) {
      const rect = calloutButtons[meta.key].getBoundingClientRect();
      if (!rect.width || !rect.height) {
        calloutGeometry = null;
        return;
      }
      const isTop = rect.top < canvasRect.top + canvasRect.height / 2;
      entries.push({
        key: meta.key,
        centerX: rect.left - canvasRect.left + rect.width / 2,
        edgeY: (isTop ? rect.bottom : rect.top) - canvasRect.top,
        isTop
      });
    }
    calloutGeometry = { entries };
    layoutCallouts();
  }

  function updateAria() {
    canvas.setAttribute(
      'aria-label',
      `Brain hologram. ${REGION_META.map(({ key, label }) => `${label} ${Math.round(targets[key] * 100)} percent`).join(', ')}${selected ? `. Selected ${REGION_META.find((m) => m.key === selected)?.label}.` : '.'}`
    );
    syncCalloutState();
  }

  function renderGridLayer(targetGridCtx, w, h, activeTheme) {
    targetGridCtx.fillStyle = rgba(activeTheme.bg, 1);
    targetGridCtx.fillRect(0, 0, w, h);

    const cx = w * 0.49;
    const cy = h * 0.54;
    const gridScale = Math.min(w * 0.46, h * 0.43);
    const maxR = Math.hypot(w, h);

    targetGridCtx.save();
    targetGridCtx.translate(cx, cy);

    for (let ring = 1; ring <= 9; ring++) {
      targetGridCtx.beginPath();
      targetGridCtx.arc(0, 0, gridScale * ring * 0.21, 0, TAU);
      targetGridCtx.strokeStyle = rgba(activeTheme.grid, ring % 2 ? 0.085 : 0.05);
      targetGridCtx.lineWidth = 0.7;
      targetGridCtx.stroke();
    }

    const spokes = 18;
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * TAU;
      targetGridCtx.beginPath();
      targetGridCtx.moveTo(Math.cos(a) * gridScale * 0.16, Math.sin(a) * gridScale * 0.16);
      targetGridCtx.lineTo(Math.cos(a) * maxR, Math.sin(a) * maxR);
      targetGridCtx.strokeStyle = rgba(activeTheme.grid, s % 3 === 0 ? 0.065 : 0.035);
      targetGridCtx.lineWidth = 0.6;
      targetGridCtx.stroke();
    }
    targetGridCtx.restore();
  }

  function resize() {
    const rect = containerEl.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(300, rect.height || Math.min(560, width * 0.78));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr());
    canvas.height = Math.round(height * dpr());
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);

    gridLayer.width = canvas.width;
    gridLayer.height = canvas.height;
    gridCtx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    theme = readHoloTheme(containerEl);
    renderGridLayer(gridCtx, width, height, theme);
    overlayVisible = overlayQuery.matches;
    if (overlayVisible) measureCallouts();
    else calloutGeometry = null;
    draw(performance.now(), reducedMotion.matches);
  }

  function draw(timestamp, staticFrame = false, targetCtx = ctx, canvasWidth = width, canvasHeight = height, levels = shown, selectedKey = selected) {
    const c = targetCtx;
    const w = canvasWidth;
    const h = canvasHeight;
    if (!w || !h) return;

    const scale = Math.min(w * 0.43, h * 0.42);
    const cx = w * 0.49;
    const cy = h * 0.54;
    const rx = scale * 0.78;
    const ry = scale * 0.76;

    c.clearRect(0, 0, w, h);
    if (targetCtx === mainCtx && w === width && h === height) {
      c.drawImage(gridLayer, 0, 0, w, h);
    } else {
      renderGridLayer(c, w, h, theme);
    }

    const animate = !staticFrame && !reducedMotion.matches;
    const yaw = animate ? timestamp * 0.00016 : 0.08;
    const pitch = animate ? 0.11 + Math.sin(timestamp * 0.00045) * 0.035 : 0.11;
    const scanY = animate ? ((timestamp * 0.065) % (h * 1.2)) - h * 0.1 : -999;

    const baseY = cy + ry * 0.96;
    c.save();
    c.beginPath();
    c.ellipse(cx, baseY, rx * 0.56, ry * 0.095, 0, 0, TAU);
    c.strokeStyle = rgba(theme.primary, 0.22);
    c.lineWidth = 1;
    c.stroke();

    c.beginPath();
    c.ellipse(cx, baseY, rx * 0.42, ry * 0.068, 0, 0, TAU);
    c.strokeStyle = rgba(theme.accent, selectedKey ? 0.36 : 0.18);
    c.lineWidth = 0.8;
    c.stroke();

    for (let t = 0; t < 24; t++) {
      const a = (t / 24) * TAU + (animate ? yaw * 0.5 : 0);
      const x1 = cx + Math.cos(a) * rx * 0.53;
      const y1 = baseY + Math.sin(a) * ry * 0.089;
      const x2 = cx + Math.cos(a) * rx * 0.59;
      const y2 = baseY + Math.sin(a) * ry * 0.10;
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.strokeStyle = rgba(theme.primary, t % 6 === 0 ? 0.36 : 0.14);
      c.lineWidth = 0.7;
      c.stroke();
    }
    c.restore();

    const pulseByRegion = {};
    for (const { key } of REGION_META) pulseByRegion[key] = 0;
    if (animate) {
      for (const item of pulses) {
        const age = timestamp - item.start;
        if (age < 0 || age > 1050) continue;
        const env = item.strength * Math.pow(1 - age / 1050, 1.35);
        if (item.key === 'all') {
          for (const { key } of REGION_META) pulseByRegion[key] = Math.max(pulseByRegion[key], env);
        } else if (pulseByRegion[item.key] !== undefined) {
          pulseByRegion[item.key] = Math.max(pulseByRegion[item.key], env);
        }
      }
    }

    for (let f = 0; f < GEO.fibers.length; f++) {
      const fiber = GEO.fibers[f];
      const level = fiber.key ? (levels[fiber.key] || 0) : 0;
      const pulse = fiber.key ? (pulseByRegion[fiber.key] || 0) : 0;
      const isSelected = selectedKey && fiber.key === selectedKey;
      const activeBoost = level * 0.85 + pulse * 0.9 + (isSelected ? 0.55 : 0);
      const isRed = activeBoost > 0.24 && seeded(fiber.seed * 13 + 7) < 0.28 + activeBoost * 0.65;

      const proj = fiber.verts.map((v) => project3D(v.x, v.y, v.z, yaw, pitch, cx, cy, rx, ry));
      const avgZ = proj.reduce((s, p) => s + p.z, 0) / proj.length;
      const depthAlpha = clamp(0.32 + (avgZ + 0.8) * 0.42, 0.14, 0.95);
      const flicker = animate ? 0.78 + 0.22 * Math.sin(timestamp * 0.0038 + fiber.phase) : 1;

      c.beginPath();
      c.moveTo(proj[0].sx, proj[0].sy);
      for (let k = 1; k < proj.length - 1; k++) {
        const mx = (proj[k].sx + proj[k + 1].sx) * 0.5;
        const my = (proj[k].sy + proj[k + 1].sy) * 0.5;
        c.quadraticCurveTo(proj[k].sx, proj[k].sy, mx, my);
      }
      const last = proj[proj.length - 1];
      c.lineTo(last.sx, last.sy);

      if (isRed) {
        c.strokeStyle = rgba(theme.accent, clamp((0.24 + activeBoost * 0.52) * depthAlpha * flicker, 0.1, 0.92));
        c.lineWidth = 0.7 + activeBoost * 0.55;
        c.shadowColor = rgba(theme.accent, 0.72);
        c.shadowBlur = 3 + pulse * 4;
      } else {
        const baseA = (fiber.bright ? 0.42 : 0.19) * depthAlpha * flicker;
        c.strokeStyle = rgba(theme.primary, baseA);
        c.lineWidth = fiber.bright ? 0.75 : 0.48;
        c.shadowBlur = 0;
      }
      c.stroke();

      if (animate && (pulse > 0.08 || (fiber.bright && seeded(fiber.seed + 313) > 0.84))) {
        const speed = pulse > 0.08 ? 0.0024 : 0.00085;
        const u = ((timestamp * speed + fiber.phase) % 1) * (proj.length - 1);
        const idx = Math.floor(u);
        const frac = u - idx;
        const a = proj[idx];
        const b = proj[Math.min(proj.length - 1, idx + 1)];
        const sx = a.sx + (b.sx - a.sx) * frac;
        const sy = a.sy + (b.sy - a.sy) * frac;
        c.beginPath();
        c.arc(sx, sy, pulse > 0.08 ? 1.5 + pulse * 1.1 : 1.05, 0, TAU);
        c.fillStyle = rgba(pulse > 0.08 ? theme.accent : theme.primary, 0.92);
        c.shadowColor = rgba(pulse > 0.08 ? theme.accent : theme.primary, 0.9);
        c.shadowBlur = 5;
        c.fill();
      }
    }
    c.shadowBlur = 0;

    for (let i = 0; i < GEO.points.length; i++) {
      const p = GEO.points[i];
      const pr = project3D(p.x, p.y, p.z, yaw, pitch, cx, cy, rx, ry);

      const radialDist = Math.hypot((pr.sx - cx) / rx, (pr.sy - cy) / ry);
      const fresnel = clamp(1 - Math.abs(pr.z) * 0.95, 0, 1) * 0.55 + clamp(radialDist - 0.55, 0, 0.45);
      const depth = clamp(0.28 + (pr.z + 0.85) * 0.44, 0.14, 1);

      const flicker = animate ? 0.72 + 0.28 * Math.sin(timestamp * (0.0045 + (p.seed % 7) * 0.0007) + p.phase) : 1;
      const scanBoost = animate && Math.abs(pr.sy - scanY) < 16 ? (1 - Math.abs(pr.sy - scanY) / 16) * 0.45 : 0;

      const level = p.key ? (levels[p.key] || 0) : 0;
      const pulse = p.key ? (pulseByRegion[p.key] || 0) : 0;
      const isSelected = selectedKey && p.key === selectedKey;
      const activeStrength = level * 0.85 + pulse * 0.9 + (isSelected ? 0.45 : 0);
      const showRed = activeStrength > 0.14 && seeded(p.seed + 4444) < 0.22 + activeStrength * 0.78;

      const radius = p.r * pr.persp * (showRed ? 1.12 + pulse * 0.55 : 0.85 + fresnel * 0.35);

      if (showRed) {
        const a = clamp((0.32 + activeStrength * 0.55 + fresnel * 0.2 + scanBoost) * depth * flicker, 0.12, 0.98);
        c.fillStyle = rgba(theme.accent, a);
        if (fresnel > 0.45 || pulse > 0.15) {
          c.shadowColor = rgba(theme.accent, 0.85);
          c.shadowBlur = 3 + pulse * 5;
        } else {
          c.shadowBlur = 0;
        }
      } else {
        const rimAlpha = (0.20 + fresnel * 0.52 * p.rimBias + (p.fissure ? 0.22 : 0) + scanBoost) * depth * flicker;
        c.fillStyle = rgba(theme.primary, clamp(rimAlpha, 0.08, 0.92));
        if (fresnel > 0.62 && p.r > 0.95) {
          c.shadowColor = rgba(theme.primary, 0.65);
          c.shadowBlur = 3;
        } else {
          c.shadowBlur = 0;
        }
      }
      c.fillRect(pr.sx - radius * 0.5, pr.sy - radius * 0.5, radius, radius);
    }
    c.shadowBlur = 0;

    c.font = '500 8px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < GEO.glyphs.length; i++) {
      const g = GEO.glyphs[i];
      const pr = project3D(g.x, g.y, g.z, yaw, pitch, cx, cy, rx, ry);
      if (pr.z < -0.1) continue;
      const flicker = animate ? 0.5 + 0.5 * Math.sin(timestamp * 0.0026 + g.phase) : 0.8;
      const level = g.key ? (levels[g.key] || 0) : 0;
      const isActive = (selectedKey && g.key === selectedKey) || level > 0.45;
      c.fillStyle = rgba(isActive ? theme.accent : theme.primary, (0.14 + (isActive ? 0.24 : 0)) * flicker);
      c.fillText(g.char, pr.sx, pr.sy);
    }

    for (let i = 0; i < GEO.dust.length; i++) {
      const d = GEO.dust[i];
      const dy = animate ? ((d.y - timestamp * 0.00004 * d.speed + 1) % 2) - 1 : d.y;
      const pr = project3D(d.x, dy, d.z, yaw * 0.4, pitch, cx, cy, rx, ry);
      const a = (0.12 + 0.18 * (animate ? 0.5 + 0.5 * Math.sin(timestamp * 0.002 + d.phase) : 0.5));
      c.fillStyle = rgba(theme.primary, a);
      c.fillRect(pr.sx, pr.sy, d.r, d.r);
    }

    c.fillStyle = rgba(theme.primary, 0.028);
    for (let y = 0; y < h; y += 3) {
      c.fillRect(0, y, w, 0.6);
    }
    if (animate && scanY > -20 && scanY < h + 20) {
      const scanGrad = c.createLinearGradient(0, scanY - 14, 0, scanY + 14);
      scanGrad.addColorStop(0, rgba(theme.primary, 0));
      scanGrad.addColorStop(0.5, rgba(theme.primary, 0.045));
      scanGrad.addColorStop(1, rgba(theme.primary, 0));
      c.fillStyle = scanGrad;
      c.fillRect(0, scanY - 14, w, 28);
    }

    if (targetCtx !== mainCtx) {
      drawExportCallouts(c, theme, w, h, levels);
    }
    if (!staticFrame) {
      pulses.splice(0, pulses.length, ...pulses.filter((p) => timestamp - p.start < 1080));
    }
  }

  function frame(now) {
    raf = 0;
    if (destroyed || !visible()) {
      previousTime = 0;
      return;
    }
    const dt = previousTime ? Math.min(64, now - previousTime) : 16;
    previousTime = now;
    for (const key of Object.keys(shown)) {
      shown[key] = easeLevel(shown[key], targets[key] || 0, reducedMotion.matches ? Math.min(32, dt * 2) : dt);
    }
    draw(now, reducedMotion.matches);
    const stillEasing = Object.keys(shown).some((key) => Math.abs(shown[key] - (targets[key] || 0)) > 0.003);
    if (!reducedMotion.matches || stillEasing || pulses.length) {
      raf = requestAnimationFrame(frame);
    }
  }

  function start() {
    if (!raf && visible() && !destroyed) raf = requestAnimationFrame(frame);
  }

  function refresh(next) {
    Object.assign(targets, next.regions);
    selected = next.selected;
    updateAria();
    start();
  }

  const unsub = store.subscribe(refresh);
  const unpulse = store.on('pulse', ({ region, strength }) => {
    pulses.push({ key: region, strength, start: performance.now() });
    start();
  });

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(containerEl);

  const intersectionObserver = new IntersectionObserver(([entry]) => {
    intersectionRatio = entry.isIntersecting ? entry.intersectionRatio || 0.01 : 0;
    if (visible()) start();
    else { cancelAnimationFrame(raf); raf = 0; }
  });
  intersectionObserver.observe(containerEl);

  const themeObserver = new MutationObserver(() => {
    theme = readHoloTheme(containerEl);
    if (width && height) renderGridLayer(gridCtx, width, height, theme);
    draw(performance.now(), reducedMotion.matches);
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });

  const visibilityChange = () => {
    if (visible()) start();
    else { cancelAnimationFrame(raf); raf = 0; }
  };
  const reducedChange = () => {
    if (reducedMotion.matches) draw(performance.now(), true);
    else start();
  };
  const overlayChange = () => resize();
  document.addEventListener('visibilitychange', visibilityChange);
  reducedMotion.addEventListener?.('change', reducedChange);
  overlayQuery.addEventListener?.('change', overlayChange);

  canvas.addEventListener('click', (event) => {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(width * 0.43, height * 0.42);
    const cx = width * 0.49;
    const cy = height * 0.54;
    const rx = scale * 0.78;
    const ry = scale * 0.76;
    const x = (event.clientX - rect.left - cx) / rx;
    const y = (event.clientY - rect.top - cy) / ry;
    const key = regionAtPoint(x, y, 0, 0, 1, 1);
    store.select(key === selected ? null : key);
  });

  canvas.addEventListener('keydown', (event) => {
    const i = REGION_META.findIndex((m) => m.key === selected);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      store.select(selected ? null : REGION_META[0].key);
    } else if (step) {
      event.preventDefault();
      store.select(REGION_META[(i + step + REGION_META.length) % REGION_META.length].key);
    }
  });

  resize();
  refresh(state);
  start();

  async function exportShareImage({ regionLevels = {}, streak = 0, topNotes = [] } = {}) {
    const out = document.createElement('canvas');
    out.width = 1080;
    out.height = 1350;
    const octx = out.getContext('2d');
    const activeTheme = readHoloTheme(containerEl);
    octx.fillStyle = rgba(activeTheme.bg, 1);
    octx.fillRect(0, 0, out.width, out.height);
    const exportLevels = Object.fromEntries(REGION_META.map(({ key }) => [key, clamp(Number(regionLevels[key]) || 0, 0, 1)]));
    draw(0, true, octx, out.width, out.height, exportLevels, null);
    octx.font = '600 26px Inter, Arial';
    octx.fillStyle = rgba(activeTheme.text, 0.96);
    octx.textAlign = 'left';
    octx.fillText('NEXUS  /  BRAIN SIGNAL', 76, 82);
    octx.font = '400 17px Inter, Arial';
    octx.fillStyle = rgba(activeTheme.muted, 0.9);
    octx.textAlign = 'right';
    octx.fillText(`${streak} DAY STREAK`, 1004, 82);
    const lines = (Array.isArray(topNotes) ? topNotes : []).slice(0, 3);
    octx.textAlign = 'left';
    octx.font = '500 19px Inter, Arial';
    octx.fillStyle = rgba(activeTheme.text, 0.85);
    lines.forEach((note, i) => octx.fillText(String(note).slice(0, 74), 78, 1190 + i * 34));
    return new Promise((resolve, reject) => out.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG export failed')), 'image/png'));
  }

  function destroy() {
    destroyed = true;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    themeObserver.disconnect();
    unsub();
    unpulse();
    document.removeEventListener('visibilitychange', visibilityChange);
    reducedMotion.removeEventListener?.('change', reducedChange);
    overlayQuery.removeEventListener?.('change', overlayChange);
    calloutGeometry = null;
    containerEl.replaceChildren();
  }

  return { destroy, resize, exportShareImage };
}