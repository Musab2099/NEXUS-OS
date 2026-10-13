import { test, expect, openPage } from '../helpers/deterministic.js';

test.use({ det: { realClock: true } });

for (const route of ['/', '/gym', '/grind', '/live-workout.html']) {
  test(`performance budgets — ${route}`, async ({ deterministic }, testInfo) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      window.__layoutShift = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__layoutShift += entry.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await openPage({ page }, route);
    await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus())).toBe('synced');
    const metrics = await page.evaluate(() => ({
      domReadyMs: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
      resources: performance.getEntriesByType('resource').filter(r => !new URL(r.name).pathname.includes('/rpc/')).length,
      rpcRequests: performance.getEntriesByType('resource').filter(r => new URL(r.name).pathname.includes('/rpc/')).length,
      sameOriginBytes: performance.getEntriesByType('resource').filter(r => new URL(r.name).origin === location.origin).reduce((sum, r) => sum + r.decodedBodySize, 0),
      cls: window.__layoutShift
    }));
    const started = performance.now();
    if (route === '/live-workout.html') {
      await page.locator('.day-card').first().click();
      await expect(page.locator('.day-card').first()).toHaveClass(/sel/);
    } else {
      await page.locator('[data-theme-button]').first().click();
      await expect(page.locator('[data-theme-menu]').first()).toBeVisible();
    }
    metrics.themeInteractionMs = performance.now() - started;
    await testInfo.attach('performance-metrics', { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' });
    expect(metrics.domReadyMs).toBeLessThan(5000);
    // Static assets and the deliberate 30-day data hydration have separate
    // budgets so adding an image cannot hide behind fewer RPCs (or vice versa).
    expect(metrics.resources).toBeLessThan(30);
    expect(metrics.rpcRequests).toBeLessThan(80);
    expect(metrics.sameOriginBytes).toBeLessThan(2_000_000);
    expect(metrics.cls).toBeLessThan(0.1);
    expect(metrics.themeInteractionMs).toBeLessThan(2000);
  });
}
