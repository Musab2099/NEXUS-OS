/**
 * Deterministic runtime for NEXUS specs.
 *
 * Every page gets, in order (all before the app's own scripts run):
 *   1. A fixed wall clock via page.clock.setFixedTime (timers keep ticking so
 *      requestAnimationFrame animations still run and sync timeouts still fire).
 *   2. A seeded Math.random.
 *   3. Seeded localStorage (per test, never shared between tests).
 *   4. Mocked network: fonts (local @font-face), Chart.js (vendored fixture),
 *      the /api/state gateway (in-memory store with controllable scenarios).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import { INTER_FONTFACE_CSS, todayKey } from './index.js';
import { createStateGatewayMock } from './supabase-mock.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHART_FIXTURE = fs.readFileSync(path.join(HERE, '../fixtures/chart.umd.min.js'), 'utf8');

export const FIXED_NOW = new Date('2026-03-15T10:30:00');

/**
 * Storage seed helpers — values are plain objects; they are JSON-round-tripped
 * into addInitScript so each page starts from identical state.
 */
export function makeStorageSeed(entries = {}) {
  const serialized = JSON.parse(JSON.stringify(entries));
  return {
    entries: serialized,
    initScript: `(() => {
      if (sessionStorage.getItem('nexus-test-storage-seeded')) return;
      sessionStorage.setItem('nexus-test-storage-seeded', '1');
      const seed = ${JSON.stringify(serialized)};
      for (const [key, value] of Object.entries(seed)) {
        try { window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value)); }
        catch (error) { console.warn('seed failed for ' + key, error); }
      }
    })();`,
  };
}

export const test = base.extend({
  /** Options: storage — localStorage seed; fixedNow — Date to pin the clock to. */
  det: [{ storage: {}, fixedNow: null, realClock: false }, { option: true }],

  deterministic: async ({ page, det }, use) => {
    const fixedNow = det.fixedNow instanceof Date ? det.fixedNow : FIXED_NOW;

    // 1. Wall clock — pinned Date, real timers (keeps rAF + sync timeouts alive).
    if (!det.realClock) await page.clock.setFixedTime(fixedNow);

    // 2. Math.random seed + silent service-worker stub (the real SW is
    //    exercised by the PWA layer with serviceWorkers: 'allow').
    await page.addInitScript(() => {
      let state = 0x2f6e2b1;
      Math.random = () => {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        return state / 0x7fffffff;
      };
      if ('serviceWorker' in navigator) {
        Object.defineProperty(navigator.serviceWorker, 'register', { value: () => Promise.resolve({}) });
      }
    });

    // 3. Seeded storage.
    const seed = makeStorageSeed({ 'nexus-theme': 'nexus-dark', nexus_lock_in_migration_v1: '1', nexus_passphrase_v1: JSON.stringify('correct-test-key'), ...(det.storage || {}) });
    await page.addInitScript(seed.initScript);

    // 4. Network mocks.
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ contentType: 'text/css', body: INTER_FONTFACE_CSS })
    );
    await page.route('https://fonts.gstatic.com/**', (route) => route.fulfill({ contentType: 'font/woff2', body: '' }));
    await page.route('https://cdn.jsdelivr.net/npm/chart.js@**', (route) =>
      route.fulfill({ contentType: 'application/javascript', body: CHART_FIXTURE })
    );
    const gateway = createStateGatewayMock();
    await gateway.attach(page);

    // 5. Failure collectors for assertions.
    const problems = [];
    const failedRequests = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => failedRequests.push(`${r.url()} → ${r.failure()?.errorText}`));
    page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} → HTTP ${r.status()}`); });

    await use({ page, gateway, problems: () => problems, failedRequests: () => failedRequests, seed: seed.entries });
  },
});

/** Navigates with the shared deterministic fixture and waits for the app to settle. */
export async function openPage({ page }, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

export { expect, todayKey };
