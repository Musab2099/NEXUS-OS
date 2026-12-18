// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * NEXUS-OS Playwright Config — one config, three projects.
 *
 *  - chromium-desktop: full suite. Matrix specs (page health, visual, a11y)
 *    iterate both viewports (1440x900 + 390x844) internally so the heavy
 *    page × theme × viewport matrix runs exactly once.
 *  - chromium-mobile:  real mobile emulation (touch, DPR, UA) for the
 *    interaction-heavy layers (feature logic, accessibility, sync).
 *  - webkit-mobile:    Safari engine on mobile viewport for page health +
 *    accessibility (Safari-specific robustness).
 *
 * BASE_URL=https://... runs against a deployed preview instead of dist/.
 */

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3100';

const MOBILE_IGNORE = ['**/layer1-*.spec.js', '**/layer2-*.spec.js', '**/layer3-*.spec.js', '**/layer6-*.spec.js', '**/layer7-*.spec.js'];
const WEBKIT_IGNORE = ['**/layer2-*.spec.js', '**/layer3-*.spec.js', '**/layer4-*.spec.js', '**/layer6-*.spec.js', '**/layer7-*.spec.js'];

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  expect: {
    timeout: 8_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  retries: 1,
  workers: process.env.CI ? 2 : 4,

  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],

  use: {
    baseURL: BASE_URL,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    headless: true,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'on-first-retry',
    actionTimeout: 10_000,
  },

  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'chromium-desktop-1920',
      testMatch: ['**/desktop-*.spec.js'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } },
    },
    {
      name: 'chromium-mobile',
      testIgnore: MOBILE_IGNORE,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'webkit-mobile',
      testIgnore: WEBKIT_IGNORE,
      use: {
        ...devices['iPhone 13'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],

  // Builds NEXUS and serves dist/ — skipped when BASE_URL is set (CI/Vercel)
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'node scripts/build.js && node tests/server.cjs',
        cwd: '../',
        env: { SUPABASE_URL: 'https://supabase.test', SUPABASE_KEY: 'test-anon-key' },
        url: 'http://127.0.0.1:3100',
        reuseExistingServer: false,
        timeout: 90_000,
      },
});
