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
  for (const path of ['/index.html', '/gym.html', '/health.html', '/skills/index.html', '/grind/index.html', '/brain/index.html', '/offline.html', '/scripts/nexus-stats.js', '/scripts/events.js', '/scripts/brain-store.js']) expect(assets).toContain(path);
});

test('fresh offline clean routes, cached reload and unknown-page fallback work', async ({ page, context }) => {
  await install(page);
  await context.setOffline(true);
  for (const route of ['/gym', '/health', '/skills', '/grind']) {
    await page.goto(route);
    await expect(page.locator('header[data-navbar]')).toBeVisible();
  }
  await page.reload();
  await expect(page.locator('#taskInput')).toBeVisible();
  await page.goto('/not-precached');
  await expect(page.locator('.offline-card')).toBeVisible();
  await context.setOffline(false);
  await page.goto('/gym');
  await expect(page.locator('.day-tab')).toHaveCount(4);
});

test('redirected document navigation remains usable with an active worker', async ({ page }) => {
  await install(page);
  await page.goto('/__test_redirect');
  await expect(page.locator('.day-tab')).toHaveCount(4);
});

test('manifest and install icons are served with valid metadata', async ({ request }) => {
  const response = await request.get('/manifest.json');
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.start_url).toBe('/');
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) {
    const image = await request.get(icon.src);
    expect(image.ok()).toBe(true);
    expect(image.headers()['content-type']).toBe('image/png');
    expect((await image.body()).subarray(1, 4).toString()).toBe('PNG');
  }
});
