import { chromium } from './node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

const outDir = new URL('../docs/hologram-compare/', import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
  let file = path.resolve(root, `.${pathname}`);
  if (pathname === '/brain.html') file = path.join(root, 'src/pages/brain.html');
  else if (pathname.startsWith('/scripts/') || pathname.startsWith('/styles/') || pathname.startsWith('/data/')) file = path.join(root, 'dist', pathname.slice(1));
  if (!file.startsWith(root + path.sep) || !fsSync.existsSync(file)) { res.writeHead(404).end(); return; }
  const mime = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.png') ? 'image/png' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' }); fsSync.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(3101, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 937, height: 707 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto('http://127.0.0.1:3101/tests/hologram-harness.html');
await page.locator('canvas.brain-hologram-canvas').waitFor();
await page.locator('.controls').evaluate((el) => { el.style.display = 'none'; });
await page.locator('.stage').evaluate((el) => { el.style.width = '937px'; el.style.height = '707px'; });
await page.waitForTimeout(1000);

const refUrl = 'http://127.0.0.1:3101/docs/hologram-refs/reference.png';
const states = [
  { name: 'iteration-1', values: { focus: 0, body: 0, people: 0, create: 0, habits: 0 }, selected: null },
  { name: 'iteration-2', values: { focus: .95, body: .65, people: .15, create: .1, habits: .1 }, selected: 'focus' },
  { name: 'iteration-3', values: { focus: .78, body: .9, people: .12, create: .12, habits: .12 }, selected: null },
  { name: 'all-one', values: { focus: 1, body: 1, people: 1, create: 1, habits: 1 }, selected: null }
];
const reports = [];
for (const sample of states) {
  await page.evaluate(({ values, selected }) => {
    const h = window.hologramHarness;
    Object.assign(h.state.regions, values); h.state.selected = selected;
    for (const input of document.querySelectorAll('input[data-region]')) {
      input.value = String(values[input.dataset.region]); input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    h.store.select(selected);
  }, sample);
  await page.waitForTimeout(1000);
  const screenshot = await page.locator('canvas.brain-hologram-canvas').screenshot();
  await fs.writeFile(new URL(`${sample.name}-render.png`, outDir), screenshot);
  const comparison = await page.evaluate(async ({ renderedData, refUrl }) => {
    const load = (src) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src; });
    const [reference, render] = await Promise.all([load(refUrl), load(`data:image/png;base64,${renderedData}`)]);
    const w = reference.width, h = reference.height, canvas = document.createElement('canvas');
    canvas.width = w * 2; canvas.height = h * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#070809'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(reference, 0, 0, w, h); ctx.drawImage(render, w, 0, w, h);
    const refPixels = document.createElement('canvas'), renderPixels = document.createElement('canvas'); refPixels.width = renderPixels.width = w; refPixels.height = renderPixels.height = h;
    const refCtx = refPixels.getContext('2d', { willReadFrequently: true }), renderCtx = renderPixels.getContext('2d', { willReadFrequently: true });
    refCtx.drawImage(reference, 0, 0, w, h); renderCtx.drawImage(render, 0, 0, w, h);
    const a = refCtx.getImageData(0, 0, w, h).data, b = renderCtx.getImageData(0, 0, w, h).data;
    let sum = 0;
    const diff = ctx.createImageData(w, h);
    for (let i = 0; i < a.length; i += 4) {
      const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
      sum += d;
      diff.data[i] = Math.min(255, d * 3.4); diff.data[i + 1] = Math.min(140, d * 1.2); diff.data[i + 2] = 22; diff.data[i + 3] = 255;
    }
    ctx.putImageData(diff, 0, h);
    ctx.fillStyle = '#f1f2f3'; ctx.font = '18px Arial'; ctx.fillText('REFERENCE', 16, 26); ctx.fillText('CANVAS RENDER', w + 16, 26); ctx.fillText('AMPLIFIED RGB DIFFERENCE', 16, h + 26);
    return { dataUrl: canvas.toDataURL('image/png'), mae: sum / (w * h), width: render.width, height: render.height };
  }, { renderedData: screenshot.toString('base64'), refUrl });
  const png = Buffer.from(comparison.dataUrl.split(',')[1], 'base64');
  await fs.writeFile(new URL(`${sample.name}.png`, outDir), png);
  reports.push({ name: sample.name, levels: sample.values, selected: sample.selected, rgbMeanAbsoluteDifference: Number(comparison.mae.toFixed(2)), canvas: `${comparison.width}x${comparison.height}` });
}

const canvasSelection = await page.locator('canvas.brain-hologram-canvas').evaluate((el) => new Promise((resolve) => {
  const h = window.hologramHarness;
  const clickPoint = (x, y) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
  const rect = el.getBoundingClientRect(), cx = rect.width * .48, cy = rect.height * .58;
  const scale = Math.min(rect.width * .46, rect.height * .43), rx = scale * .82, ry = scale * .79;
  clickPoint(rect.left + cx - .25 * rx, rect.top + cy - .22 * ry);
  const chosen = h.state.selected;
  clickPoint(rect.left + cx - .25 * rx, rect.top + cy - .22 * ry);
  resolve({ selectedOnFirstClick: chosen, clearedOnSecondClick: h.state.selected === null });
}));
const keyboardSelection = await page.evaluate(() => new Promise((resolve) => {
  const canvas = document.querySelector('canvas'); const h = window.hologramHarness;
  canvas.focus(); canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const enterSelected = h.state.selected;
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  const arrowSelected = h.state.selected;
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  resolve({ enterSelected, arrowSelected, enterCleared: h.state.selected === null });
}));
const interaction = await page.evaluate(async () => {
  const h = window.hologramHarness;
  h.store.select('body'); h.store.select(null);
  document.querySelector('button:nth-of-type(1)')?.click();
  document.querySelectorAll('.controls button')[0].click();
  document.querySelectorAll('.controls button')[1].click();
  h.state.regions.focus = 1; h.store.select('focus');
  for (const fn of [...document.querySelectorAll('input[data-region]')].slice(0, 1)) { fn.value = '1'; fn.dispatchEvent(new Event('input', { bubbles: true })); }
  const blob = await h.renderer.exportShareImage({ regionLevels: h.state.regions, streak: 7, topNotes: ['Harness note'] });
  let selected = h.state.selected, bitmap = await createImageBitmap(blob);
  return { selected, exportType: blob.type, exportSize: blob.size, exportDimensions: `${bitmap.width}x${bitmap.height}` };
});
const responsive = [];
await page.locator('.stage').evaluate((el) => { el.style.width = '100%'; });
for (const width of [320, 768, 1440]) {
  await page.setViewportSize({ width, height: 800 });
  await page.waitForTimeout(120);
  responsive.push(await page.locator('canvas.brain-hologram-canvas').evaluate((el) => ({ viewportWidth: innerWidth, canvasCssWidth: el.clientWidth, canvasPresent: true })));
}
const aria = await page.locator('canvas.brain-hologram-canvas').getAttribute('aria-label');
const dprChecks = [];
for (const scale of [1, 2, 3]) {
  const dprContext = await browser.newContext({ viewport: { width: 480, height: 800 }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
  const dprPage = await dprContext.newPage();
  await dprPage.goto('http://127.0.0.1:3101/tests/hologram-harness.html');
  await dprPage.locator('canvas.brain-hologram-canvas').waitFor();
  dprChecks.push(await dprPage.locator('canvas').evaluate((el) => ({ dpr: devicePixelRatio, cssWidth: el.clientWidth, pixelWidth: el.width })));
  await dprContext.close();
}
const result = { reports, canvasSelection, keyboardSelection, interaction, responsive, dprChecks, aria, pageErrors: errors };
result.fallback = await page.evaluate(() => {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, ...args) { return type === '2d' ? null : original.call(this, type, ...args); };
  const host = document.createElement('div'); document.body.appendChild(host);
  const fallbackRenderer = window.hologramHarness.mountBrainHologram(host, { store: window.hologramHarness.store });
  window.hologramHarness.state.regions.focus = .7;
  window.hologramHarness.store.select('focus');
  const rows = host.querySelectorAll('[data-region]').length;
  const label = host.querySelector('[data-region="focus"] .brain-hologram-fallback-value')?.textContent;
  fallbackRenderer.destroy(); HTMLCanvasElement.prototype.getContext = original;
  return { rows, focusLevel: label };
});
const appPage = await context.newPage();
const appErrors = [];
appPage.on('pageerror', (error) => appErrors.push(error.message));
await appPage.goto('http://127.0.0.1:3101/brain.html');
await appPage.locator('#brain-hologram-mount canvas').waitFor();
const realStoreCheck = await appPage.evaluate(async () => {
  const store = window.NexusBrain;
  const event = await store.logEvent({ region: 'focus', weight: 4, note: 'hologram harness', source: 'manual' });
  store.select('focus'); store.pulse('all', .5);
  const state = store.getState();
  const ariaLabel = document.querySelector('#brain-hologram-mount canvas').getAttribute('aria-label');
  store.deleteEvent(event.id); store.select(null);
  return { storeMethods: ['completePrompt', 'getDailyPrompt', 'getStreakInfo', 'onLocalChange', 'mergeRemote'].map((key) => [key, typeof store[key]]), focusLevel: state.regions.focus, selected: state.selected, ariaUpdated: ariaLabel.includes('Selected Focus') };
});
result.pageIntegration = { mountedCanvas: await appPage.locator('#brain-hologram-mount canvas').count(), ariaLabel: await appPage.locator('#brain-hologram-mount canvas').getAttribute('aria-label'), realStoreCheck, pageErrors: appErrors };
await fs.writeFile(new URL('comparison-results.json', outDir), JSON.stringify(result, null, 2));
await browser.close();
await new Promise((resolve) => server.close(resolve));
console.log(JSON.stringify(result, null, 2));
