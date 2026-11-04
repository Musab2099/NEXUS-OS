/**
 * Layer 5 — device-key-gated sync regression (/api/state protocol).
 *
 * Exercises the real sync.js against the mocked same-origin state gateway:
 *   - once-per-device key prompt → state write and remote hydrate
 *   - wrong key → status 'locked', writes retained, recovery on next save
 *   - offline queue collapse + reconnect flush through /api/state
 *   - NexusEvents push via the gateway's append-events action
 */

import { test, expect } from '../helpers/deterministic.js';

const NEXUS_KEY = 'correct-test-key';

test.describe('layer5 — /api/state protocol', () => {
  test('saves through /api/state after one key prompt and hydrates remote state', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      localStorage.removeItem('nexus_passphrase_v1');
      window.prompt = () => { window.__promptCount = (window.__promptCount || 0) + 1; return 'correct-test-key'; };
    });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const saved = await page.evaluate(() => NexusSync.save('layer5_state', { count: 1 }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.__promptCount)).toBe(1);
    // Device key is stored locally so later writes never prompt again.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_passphrase_v1')))).toBe(NEXUS_KEY);
    expect(await page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    // Round-trip through the mocked /api/state read action.
    await page.evaluate(() => localStorage.removeItem('layer5_state'));
    const loaded = await page.evaluate(() => NexusSync.load('layer5_state'));
    expect(loaded.source).toBe('remote');
    expect(loaded.data).toEqual({ count: 1 });
  });

  test('a rejected device key locks the client and retains writes until re-entry', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => { localStorage.removeItem('nexus_passphrase_v1'); window.prompt = () => 'wrong-test-key'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('locked');
    const rejected = await page.evaluate(() => NexusSync.save('layer5_rejected', { retained: true }));
    expect(rejected.ok).toBe(false);
    expect(rejected.queued).toBe(true);
    expect(gateway.state.has('layer5_rejected')).toBe(false);
    // User re-enters the correct device key → next save unlocks and syncs.
    await page.evaluate(() => { window.prompt = () => 'correct-test-key'; });
    const saved = await page.evaluate(() => NexusSync.save('layer5_recover', { ok: true }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    expect(gateway.state.get('layer5_recover')).toEqual({ ok: true });
    expect(gateway.state.get('layer5_rejected')).toEqual({ retained: true });
  });

  test('offline writes collapse to one queued entry and flush on reconnect', async ({ deterministic, context }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => { window.prompt = () => 'correct-test-key'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await context.setOffline(true);
    await page.evaluate(() => NexusSync.save('layer5_offline', { count: 1 }));
    await page.evaluate(() => NexusSync.save('layer5_offline', { count: 2 }));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_sync_queue_v1')).length)).toBe(1);
    expect(await page.evaluate(() => NexusSync.load('layer5_offline'))).toMatchObject({ source: 'local', data: { count: 2 } });
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    expect(gateway.state.get('layer5_offline')).toEqual({ count: 2 });
  });

  test('deleting a key clears the cloud row and removes a stale local copy', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => { window.prompt = () => 'correct-test-key'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await page.evaluate(() => NexusSync.save('layer5_delete', { count: 1 }));
    expect(gateway.state.get('layer5_delete')).toEqual({ count: 1 });

    const removed = await page.evaluate(() => NexusSync.remove('layer5_delete'));
    expect(removed.ok).toBe(true);
    expect(gateway.state.has('layer5_delete')).toBe(false);
    expect(gateway.state.get('nexus_deletions_v1').layer5_delete).toBeGreaterThan(0);

    // A device that never saw the delete still holds the old copy locally.
    await page.evaluate(() => localStorage.setItem('layer5_delete', JSON.stringify({ count: 1 })));
    const loaded = await page.evaluate(async () => {
      await NexusSync.syncDeletions();
      return NexusSync.load('layer5_delete');
    });
    expect(loaded.deleted).toBe(true);
    expect(loaded.data).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('layer5_delete'))).toBeNull();
  });

  test('NexusEvents pushes its event shape through the gateway', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => { window.prompt = () => 'correct-test-key'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const event = await page.evaluate(() => {
      const appended = NexusEvents.eventFromLog({ name: 'Deep work block', xp: 55, cat: 'focus', date: '2026-10-06', ts: 1773567000000 });
      NexusEvents.appendLocal(appended);
      return appended;
    });
    expect(event).toMatchObject({ module: 'grind', type: 'xp', value: { xp: 55, cat: 'focus' }, meta: { date: '2026-10-06' } });
    expect(await page.evaluate(() => NexusEvents.pushRemote())).toBe(true);
    // Push is idempotent — the acked log prevents duplicate remote writes.
    expect(await page.evaluate(() => NexusEvents.pushRemote())).toBe(true);
    const pushed = gateway.events.filter(e => e.id === event.id);
    expect(pushed.length).toBe(1);
    expect(pushed[0]).toMatchObject({ module: 'grind', type: 'xp' });
    expect(JSON.parse(JSON.stringify(pushed[0].value))).toEqual({ xp: 55, cat: 'focus', name: 'Deep work block' });
  });
});
