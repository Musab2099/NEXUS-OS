/**
 * Layer 5 — passphrase-gated sync regression (RPC protocol).
 *
 * Exercises the real sync.js against the mocked Supabase RPC backend:
 *   - once-per-device passphrase prompt → set_state RPC write, get_state hydrate
 *   - wrong passphrase → status 'locked', writes retained, recovery on next save
 *   - offline queue collapse + reconnect flush over the RPC protocol
 *   - NexusEvents push via append_events RPC in the migration's event shape
 */

import { test, expect } from '../helpers/deterministic.js';

const PASSPHRASE = 'correct-passphrase';

test.describe('layer5 — sync RPC protocol', () => {
  test('saves via set_state RPC after one passphrase prompt, hydrates from get_state', async ({ deterministic }) => {
    const { page, supabase } = deterministic;
    await page.addInitScript(() => {
      localStorage.removeItem('nexus_passphrase_v1');
      window.prompt = () => { window.__promptCount = (window.__promptCount || 0) + 1; return 'correct-passphrase'; };
    });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const saved = await page.evaluate(() => NexusSync.save('layer5_state', { count: 1 }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.__promptCount)).toBe(1);
    // Passphrase is stored locally so later writes never prompt again.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_passphrase_v1')))).toBe(PASSPHRASE);
    expect(await page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    // Round-trip through the mocked get_state RPC.
    await page.evaluate(() => localStorage.removeItem('layer5_state'));
    const loaded = await page.evaluate(() => NexusSync.load('layer5_state'));
    expect(loaded.source).toBe('remote');
    expect(loaded.data).toEqual({ count: 1 });
  });

  test('a rejected passphrase locks the client and retains writes until re-entry', async ({ deterministic }) => {
    const { page, supabase } = deterministic;
    await page.addInitScript(() => { localStorage.removeItem('nexus_passphrase_v1'); window.prompt = () => 'wrong-passphrase'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('locked');
    const rejected = await page.evaluate(() => NexusSync.save('layer5_rejected', { retained: true }));
    expect(rejected.ok).toBe(false);
    expect(rejected.queued).toBe(true);
    expect(supabase.state.has('layer5_rejected')).toBe(false);
    // User re-enters the correct passphrase → next save unlocks and syncs.
    await page.evaluate(() => { window.prompt = () => 'correct-passphrase'; });
    const saved = await page.evaluate(() => NexusSync.save('layer5_recover', { ok: true }));
    expect(saved.ok).toBe(true);
    expect(await page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    expect(supabase.state.get('layer5_recover')).toEqual({ ok: true });
    expect(supabase.state.get('layer5_rejected')).toEqual({ retained: true });
  });

  test('offline writes collapse to one queued entry and flush on reconnect', async ({ deterministic, context }) => {
    const { page, supabase } = deterministic;
    await page.addInitScript(() => { window.prompt = () => 'correct-passphrase'; });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    await context.setOffline(true);
    await page.evaluate(() => NexusSync.save('layer5_offline', { count: 1 }));
    await page.evaluate(() => NexusSync.save('layer5_offline', { count: 2 }));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_sync_queue_v1')).length)).toBe(1);
    expect(await page.evaluate(() => NexusSync.load('layer5_offline'))).toMatchObject({ source: 'local', data: { count: 2 } });
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => window.NexusSync.getStatus())).toBe('synced');
    expect(supabase.state.get('layer5_offline')).toEqual({ count: 2 });
  });

  test('NexusEvents pushes the migration event shape through append_events', async ({ deterministic }) => {
    const { page, supabase } = deterministic;
    await page.addInitScript(() => { window.prompt = () => 'correct-passphrase'; });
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
    const pushed = supabase.events.filter(e => e.id === event.id);
    expect(pushed.length).toBe(1);
    expect(pushed[0]).toMatchObject({ module: 'grind', type: 'xp' });
    expect(JSON.parse(JSON.stringify(pushed[0].value))).toEqual({ xp: 55, cat: 'focus', name: 'Deep work block' });
  });
});
