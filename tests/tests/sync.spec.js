import { test, expect } from './fixtures.js';

test('real sync saves remotely, hydrates, and retains offline writes until reconnect', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.NexusSync?.getStatus() === 'synced');
  const response = page.waitForResponse(r => r.url() === 'https://supabase.test/state' && r.request().method() === 'POST');
  const saved = await page.evaluate(() => NexusSync.save('phase1_sync', { count: 1 }));
  await response;
  expect(saved.ok).toBe(true);
  await page.evaluate(() => localStorage.removeItem('phase1_sync'));
  const loaded = await page.evaluate(() => NexusSync.load('phase1_sync'));
  expect(loaded.source).toBe('remote');
  expect(loaded.data).toEqual({ count: 1 });
  await context.setOffline(true);
  const offline = await page.evaluate(() => NexusSync.save('phase1_sync', { count: 2 }));
  expect(offline.local).toBe(true);
  expect(offline.queued).toBe(true);
  expect(await page.evaluate(() => NexusSync.load('phase1_sync'))).toMatchObject({ source: 'local', data: { count: 2 } });
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => NexusSync.getStatus())).toBe('synced');
  await page.evaluate(() => localStorage.removeItem('phase1_sync'));
  expect(await page.evaluate(() => NexusSync.load('phase1_sync'))).toMatchObject({ source: 'remote', data: { count: 2 } });
});
