import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

async function install(page) {
  await page.addInitScript(() => { window.prompt = () => null; });
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('built worker precaches every shipped asset and removes only obsolete NEXUS caches', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => { await caches.open('nexus-obsolete'); await caches.open('other-app'); });
  await install(page);
  const keys = await page.evaluate(() => caches.keys());
  expect(keys).not.toContain('nexus-obsolete');
  expect(keys).toContain('other-app');
  expect(keys.filter(k => /^nexus-[a-f0-9]{20}$/.test(k))).toHaveLength(1);
  const assets = await page.evaluate(async () => {
    const name = (await caches.keys()).find(k => /^nexus-[a-f0-9]{20}$/.test(k));
    return (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname);
  });
  for (const path of ['/index.html', '/gym.html', '/health.html', '/skills/index.html', '/brain/index.html', '/offline.html', '/scripts/nexus-stats.js', '/scripts/events.js', '/scripts/brain-store.js', '/vendor/chart.umd.js']) expect(assets).toContain(path);
  // Removed Grind Log page and its redirect stubs are never precached.
  for (const path of ['/grind-log.html', '/grind/index.html']) expect(assets).not.toContain(path);
  expect(assets.some((path) => /grind/i.test(path))).toBe(false);
});

test('fresh offline clean routes, cached reload and unknown-page fallback work', async ({ page, context }) => {
  await install(page);
  await context.setOffline(true);
  for (const route of ['/gym', '/health', '/skills']) {
    await page.goto(route);
    await expect(page.locator('header[data-navbar]')).toBeVisible();
  }
  await page.goto('/');
  await page.reload();
  await expect(page.locator('.greeting-h1')).toBeVisible();
  // An old offline Grind bookmark never gets cached Grind HTML: it falls back to the offline page.
  await page.goto('/grind');
  await expect(page.locator('.offline-card')).toBeVisible();
  await page.goto('/not-precached');
  await expect(page.locator('.offline-card')).toBeVisible();
  await context.setOffline(false);
  await page.goto('/gym');
  await expect(page.locator('.day-tab')).toHaveCount(4);
});

test('vendored Chart.js renders health charts and the gym heatmap fully offline', async ({ page, context }) => {
  await install(page);
  await page.evaluate(() => {
    const pad = (n) => String(n).padStart(2, '0');
    const key = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    localStorage.setItem('wellness:sleep', JSON.stringify([
      { id: 1, date: key(0), bed: '23:00', wake: '07:00', dur: 8, q: 4 },
      { id: 2, date: key(1), bed: '23:30', wake: '06:30', dur: 7, q: 3 },
    ]));
    localStorage.setItem('wellness:journal', JSON.stringify([
      { date: key(0), mood: '😊', content: 'Offline entry', ts: 2 },
      { date: key(1), mood: '😤', content: 'Offline earlier', ts: 1 },
    ]));
  });
  await context.setOffline(true);
  await page.goto('/health');
  await expect(page.locator('#sleepChart')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.getElementById('sleepChart');
    const chart = window.Chart && Chart.getChart(canvas);
    if (!chart) return 0;
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) { if (data[i] !== 0) { painted += 1; if (painted > 500) break; } }
    return painted;
  })).toBeGreaterThan(500);
  await page.locator('.tab-btn[data-tab="journal"]').click();
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.getElementById('moodTrendChart');
    const chart = window.Chart && Chart.getChart(canvas);
    if (!chart) return false;
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4) { if (data[i] !== 0) return true; }
    return false;
  })).toBe(true);
  await page.goto('/gym');
  await expect(page.locator('#heatmap')).toBeVisible();
  await expect(page.locator('#heatmap .heatmap-cell')).toHaveCount(42);
  await context.setOffline(false);
});

test('redirected document navigation remains usable with an active worker', async ({ page }) => {
  await install(page);
  await page.goto('/__test_redirect');
  await expect(page.locator('.day-tab')).toHaveCount(4);
});

test('old Grind Log HTML is gone from caches and /grind redirects to the dashboard', async ({ page }) => {
  await page.goto('/');
  // Simulate an older worker cache that still held the removed Grind Log page.
  await page.evaluate(async () => {
    const old = await caches.open('nexus-old-grind-cache');
    await old.put('/grind/index.html', new Response('<!DOCTYPE html><html><body><h1>Grind Log</h1><input id="taskInput"></body></html>', { headers: { 'Content-Type': 'text/html' } }));
  });
  await install(page);
  expect(await page.evaluate(() => caches.keys())).not.toContain('nexus-old-grind-cache');
  for (const path of ['/grind/index.html', '/grind-log.html', '/grind']) {
    const cached = await page.evaluate(async (url) => {
      const match = await caches.match(url);
      if (!match) return null;
      const text = await match.text();
      return { hasTaskInput: text.includes('taskInput'), hasGrindTitle: /<h1>Grind Log<\/h1>/.test(text) };
    }, path);
    if (cached) {
      expect(cached.hasTaskInput).toBe(false);
      expect(cached.hasGrindTitle).toBe(false);
    }
  }
  await page.goto('/grind');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.greeting-h1')).toBeVisible();
  await page.goto('/grind-log.html');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.greeting-h1')).toBeVisible();
});

test('manifest and install icons are served with valid metadata', async ({ request }) => {
  const response = await request.get('/manifest.json');
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.start_url).toBe('/');
  expect(manifest.display).toBe('standalone');
  expect(manifest.description).not.toMatch(/grind/i);
  for (const icon of manifest.icons) {
    const image = await request.get(icon.src);
    expect(image.ok()).toBe(true);
    expect(image.headers()['content-type']).toBe('image/png');
    expect((await image.body()).subarray(1, 4).toString()).toBe('PNG');
  }
});
