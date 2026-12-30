/**
 * Layer 5 — device-key-gated sync regression (/api/state protocol).
 *
 * Exercises the real sync.js against the mocked same-origin state gateway:
 *   - once-per-device key prompt → state write and remote hydrate
 *   - wrong key → status 'locked', writes retained, recovery on next save
 *   - offline queue collapse + reconnect flush through /api/state
 *   - NexusEvents push via the gateway's append-events action
 */

import { test, expect, FIXED_NOW } from '../helpers/deterministic.js';

const NEXUS_KEY = 'correct-test-key';

test.describe('layer5 — /api/state protocol', () => {
  test('saves through /api/state after one key prompt and hydrates remote state', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      localStorage.removeItem('nexus_passphrase_v1');
      window.prompt = () => { window.__promptCount = (window.__promptCount || 0) + 1; return 'should-not-be-used'; };
    });
    await page.goto('/');
    const modal = page.locator('#nxSyncKeyModal');
    await expect(modal).toBeVisible();
    await page.fill('#nxSyncKeyInput', NEXUS_KEY);
    await page.locator('#nxSyncKeySave').evaluate((el) => el.click());
    await expect(modal).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const saved = await page.evaluate(() => NexusSync.save('layer5_state', { count: 1 }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.__promptCount || 0)).toBe(0);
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
    await page.addInitScript(() => { localStorage.removeItem('nexus_passphrase_v1'); });
    await page.goto('/');
    const modal = page.locator('#nxSyncKeyModal');
    await expect(modal).toBeVisible();
    await page.fill('#nxSyncKeyInput', 'wrong-test-key');
    await page.locator('#nxSyncKeySave').evaluate((el) => el.click());
    // The 401 clears the stored key and opens one wrong-key modal.
    await expect(page.locator('#nxSyncKeyTitle')).toHaveText('Wrong sync key');
    await page.locator('#nxSyncKeyCancel').evaluate((el) => el.click());
    await expect(modal).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('nexus_passphrase_v1'))).toBeNull();
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('locked');
    const rejected = await page.evaluate(() => NexusSync.save('layer5_rejected', { retained: true }));
    expect(rejected.ok).toBe(false);
    expect(rejected.queued).toBe(true);
    expect(gateway.state.has('layer5_rejected')).toBe(false);
    // User re-enters the correct device key → next save unlocks and syncs.
    await page.evaluate(() => { NexusSync.requestPassphrase(); });
    await expect(modal).toBeVisible();
    await page.fill('#nxSyncKeyInput', NEXUS_KEY);
    await page.locator('#nxSyncKeySave').evaluate((el) => el.click());
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const saved = await page.evaluate(() => NexusSync.save('layer5_recover', { ok: true }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    expect(gateway.state.get('layer5_recover')).toEqual({ ok: true });
    expect(gateway.state.get('layer5_rejected')).toEqual({ retained: true });
  });

  test('offline writes collapse to one queued entry and flush on reconnect', async ({ deterministic, context }) => {
    const { page, gateway } = deterministic;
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

/**
 * Item-level deletion: a row removed inside a synced list must stay deleted on
 * every device, even though the pages union-merge arrays (grind logs, skill
 * sessions, sleep rows). The second device is a bare page with sync.js injected
 * so it gets its own localStorage while sharing the mocked gateway.
 */
async function openSecondDevice(browser, gateway, storage) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript((entries) => {
    try {
      localStorage.setItem('nexus-theme', JSON.stringify('midnight'));
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, JSON.stringify(value));
    } catch (_) { /* about:blank has no storage; the real origin seeds on navigation */ }
  }, { nexus_passphrase_v1: 'correct-test-key', ...storage });
  await gateway.attach(page);
  await page.goto('/offline.html');
  await page.addScriptTag({ url: '/scripts/sync.js' });
  await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
  return { context, page };
}

test.describe('layer5 — item-level deletion', () => {
  test('a stored grind entry deleted on one device stays gone on another', async ({ deterministic, browser }) => {
    const { page, gateway } = deterministic;
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');

    // The Grind Log UI is removed; sync.js list-item tombstones still apply to
    // legacy grind_log_v1 data saved through the sync API.
    await page.evaluate(async () => {
      await window.NexusSync.save('grind_log_v1', { logs: [{ name: 'Deep work', xp: 30, cat: 'code', date: '2026-03-15', ts: 1773567000000 }] });
    });
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');

    const payload = await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')));
    expect(payload.logs).toHaveLength(1);
    const entry = payload.logs[0];
    expect(entry.id).toBeTruthy();
    expect(Number(entry.updatedAt)).toBeGreaterThan(0);

    // Device B already synced the same entry.
    const second = await openSecondDevice(browser, gateway, { grind_log_v1: payload });
    try {
      expect((await second.page.evaluate(() => window.NexusSync.load('grind_log_v1'))).data.logs).toHaveLength(1);

      // Device A deletes the row by saving the remaining list.
      await page.evaluate(async () => {
        await window.NexusSync.save('grind_log_v1', { logs: [] });
      });
      await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
      expect(gateway.state.get('nexus_item_deletions_v1').grind_log_v1[entry.id]).toBeGreaterThan(0);

      const after = await second.page.evaluate(async () => {
        const loaded = await window.NexusSync.load('grind_log_v1');
        const hydrated = await window.NexusSync.hydrate('grind_log_v1', (remote, local) => {
          const byId = new Map();
          [...(remote.logs || []), ...(local.logs || [])].forEach(log => byId.set(log.id, log));
          return { logs: [...byId.values()] };
        });
        return { loaded: loaded.data, hydrated, stored: JSON.parse(localStorage.getItem('grind_log_v1') || '{}') };
      });
      expect(after.loaded.logs).toHaveLength(0);
      expect(after.hydrated.logs).toHaveLength(0);
      expect(after.stored.logs || []).toHaveLength(0);
    } finally {
      await second.context.close();
    }

    // XP derivation no longer counts the deleted legacy row.
    const stats = await page.evaluate(() => ({
      totalXP: window.NexusStats.fromStorage(localStorage).totalXP,
    }));
    expect(stats.totalXP).toBe(0);
  });

  test('a legacy grind entry keeps its data and gains an id on the next save', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      localStorage.setItem('grind_log_v1', JSON.stringify({
        logs: [{ name: 'Legacy entry', xp: 20, cat: 'code', date: '2026-03-14', ts: 1773480000000 }],
      }));
    });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');

    await page.evaluate(async () => {
      const current = JSON.parse(localStorage.getItem('grind_log_v1'));
      current.logs.push({ name: 'New entry', xp: 15, cat: 'code', date: '2026-03-15', ts: 1773567000000 });
      await window.NexusSync.save('grind_log_v1', current);
    });
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('grind_log_v1')).logs);
    expect(stored).toHaveLength(2);
    const legacy = stored.find(log => log.name === 'Legacy entry');
    expect(legacy).toMatchObject({ xp: 20, cat: 'code', date: '2026-03-14', ts: 1773480000000 });
    expect(legacy.id).toBeTruthy();
    expect(Number(legacy.updatedAt)).toBeGreaterThan(0);
    expect(stored.find(log => log.name === 'New entry').id).toBeTruthy();
    expect(stored.find(log => log.name === 'New entry').id).not.toBe(legacy.id);
  });
});
