/**
 * Layer 5 — sync key prompt regression.
 *
 * Rules under test:
 *   - a stored key is read on every page and never opens the modal
 *   - a missing key opens exactly one modal per session (Cancel does not loop)
 *   - a 401 clears the key, opens one "wrong key" modal, and never loops
 *   - a 500/network failure never clears the stored key
 *   - window.prompt is never used
 */

import { test, expect } from '../helpers/deterministic.js';

const NEXUS_KEY = 'correct-test-key';

/** Counts every distinct time the in-page sync modal opens, plus window.prompt calls. */
async function installCounters(page) {
  await page.addInitScript(() => {
    const read = (key) => Number(sessionStorage.getItem(key) || 0);
    window.__promptCalls = read('__test_prompt_calls');
    window.__keyModalViews = read('__test_key_modal_views');
    window.prompt = () => {
      window.__promptCalls += 1;
      sessionStorage.setItem('__test_prompt_calls', String(window.__promptCalls));
      return null;
    };
    let open = false;
    const scan = () => {
      const now = !!document.getElementById('nxSyncKeyModal');
      if (now && !open) {
        window.__keyModalViews += 1;
        sessionStorage.setItem('__test_key_modal_views', String(window.__keyModalViews));
      }
      open = now;
    };
    const observer = new MutationObserver(scan);
    observer.observe(document, { childList: true, subtree: true });
  });
}

async function visit(page, path) {
  await page.goto(path, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test.describe('layer5 — sync key prompt', () => {
  test('with a stored key, three page navigations open zero modals or prompts', async ({ deterministic }) => {
    const { page } = deterministic;
    await installCounters(page);
    for (const path of ['/', '/gym', '/health']) await visit(page, path);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(0);
    expect(await page.evaluate(() => window.__promptCalls)).toBe(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_passphrase_v1')))).toBe(NEXUS_KEY);
  });

  test('without a key, exactly one modal appears across three pages and Cancel does not re-prompt', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('nexus-test-no-key')) return;
      sessionStorage.setItem('nexus-test-no-key', '1');
      localStorage.removeItem('nexus_passphrase_v1');
    });
    await installCounters(page);
    await visit(page, '/');
    await expect(page.locator('#nxSyncKeyModal')).toBeVisible();
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(1);
    await page.locator('#nxSyncKeyCancel').evaluate((el) => el.click());
    await expect(page.locator('#nxSyncKeyModal')).toHaveCount(0);
    await visit(page, '/gym');
    await visit(page, '/health');
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(1);
    expect(await page.evaluate(() => window.__promptCalls)).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('nexus_passphrase_v1'))).toBeNull();
    // The visible status says the key is still needed and can reopen the modal.
    await expect(page.locator('#nxSyncChip')).toBeVisible();
    await expect(page.locator('#nxSyncChip')).toContainText('needs key');
  });

  test('after a 401 the key is cleared and one wrong-key modal appears', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('nexus-test-wrong-key')) return;
      sessionStorage.setItem('nexus-test-wrong-key', '1');
      localStorage.setItem('nexus_passphrase_v1', JSON.stringify('wrong-test-key'));
    });
    await installCounters(page);
    await visit(page, '/gym');
    const modal = page.locator('#nxSyncKeyModal');
    await expect(modal).toBeVisible();
    await expect(page.locator('#nxSyncKeyTitle')).toHaveText('Wrong sync key');
    await expect(page.locator('#nxSyncKeyMessage')).toContainText('rejected');
    expect(await page.evaluate(() => localStorage.getItem('nexus_passphrase_v1'))).toBeNull();
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(1);
    await page.locator('#nxSyncKeyCancel').evaluate((el) => el.click());
    await expect(modal).toHaveCount(0);
    await visit(page, '/');
    await visit(page, '/health');
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(1);
    expect(await page.evaluate(() => window.__promptCalls)).toBe(0);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('locked');
  });

  test('a 500 response never clears the stored key or opens the modal', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await installCounters(page);
    gateway.scenario.mode = 'http-500';
    await visit(page, '/');
    await page.evaluate(() => NexusSync.save('layer5_500', { keep: true }));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nexus_passphrase_v1')))).toBe(NEXUS_KEY);
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(0);
    expect(await page.evaluate(() => window.__promptCalls)).toBe(0);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).not.toBe('synced');
  });

  test('401 responses before document.body exists open one wrong-key modal after DOMContentLoaded', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('nexus-test-wrong-key-early')) return;
      sessionStorage.setItem('nexus-test-wrong-key-early', '1');
      localStorage.setItem('nexus_passphrase_v1', JSON.stringify('wrong-test-key'));
    });
    await installCounters(page);

    let releaseHead;
    const headHold = new Promise(resolve => { releaseHead = resolve; });
    await page.route('**/__hold-head.js', async route => {
      await headHold;
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    });
    await page.route('**/gym', async route => {
      const response = await route.fetch();
      const marker = '<script src="/scripts/sync.js"></script>';
      const html = (await response.text()).replace(marker, marker +
        '<script>window.__early = Promise.allSettled([' +
        "window.NexusSync._rpc('get_state', { p_key: 'early_a' })," +
        "window.NexusSync._rpc('get_state', { p_key: 'early_b' })," +
        "window.NexusSync._rpc('get_state', { p_key: 'early_c' })" +
        ']).finally(() => { window.__earlyDone = true; });</script>' +
        '<script src="/__hold-head.js"></script>');
      expect(html).toContain('__hold-head.js');
      await route.fulfill({ status: response.status(), headers: response.headers(), body: html });
    });

    const headRequested = page.waitForRequest('**/__hold-head.js');
    const navigation = page.goto('/gym', { waitUntil: 'load' });
    await headRequested;
    await expect.poll(() => page.evaluate(() => window.__earlyDone === true)).toBe(true);
    expect(await page.evaluate(() => ({
      bodyMissing: document.body === null,
      readyState: document.readyState,
      keyCleared: localStorage.getItem('nexus_passphrase_v1') === null,
    }))).toEqual({ bodyMissing: true, readyState: 'loading', keyCleared: true });

    releaseHead();
    await navigation;
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });

    const modal = page.locator('#nxSyncKeyModal');
    await expect(modal).toBeVisible();
    await expect(page.locator('#nxSyncKeyTitle')).toHaveText('Wrong sync key');
    await expect(page.locator('#nxSyncKeyMessage')).toContainText('rejected');
    expect(await page.evaluate(() => window.__keyModalViews)).toBe(1);
    expect(await page.evaluate(() => window.__promptCalls)).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('nexus_passphrase_v1'))).toBeNull();
  });
});
