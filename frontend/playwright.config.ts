// Browser tests (Phase 21). They drive the real app in Chromium, on a laptop screen and on a 375 px phone screen.
// Run them with the backend (port 8100, a throwaway database) and the frontend (port 5180, pointing at it) already running:
//   npm run e2e            (both screens)       npx playwright test --project=desktop      (laptop only)
// See e2e/README.md. Screenshots are saved in e2e/screenshots/.

import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  outputDir: './e2e/.results',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1, // one browser at a time: the tests share one database and a rate limit on starting demos
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5180',
    trace: 'off',
    screenshot: 'off',
  },
  projects: [
    { name: 'desktop', testIgnore: /phones\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    // A small phone: 375 px wide, touch, mobile layout.
    { name: 'phone', testIgnore: /phones\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    // The two real phones, against the PRODUCTION build served the way Vercel serves it (e2e/vercel-like-server.mjs, port 5190), so the
    // same-site /api forwarding in vercel.json is what is tested. iPhone Safari is WebKit: set E2E_WEBKIT=1 on a machine that has WebKit
    // installed (`npx playwright install webkit`, plus its system libraries). Without it the iPhone profile runs in Chromium with the iPhone's
    // screen, touch and user agent.
    { name: 'iphone', testMatch: /phones\.spec/, use: { ...devices['iPhone 15'], baseURL: 'http://localhost:5190', defaultBrowserType: process.env.E2E_WEBKIT ? 'webkit' : 'chromium' } },
    { name: 'android', testMatch: /phones\.spec/, use: { ...devices['Pixel 7'], baseURL: 'http://localhost:5190' } },
  ],
})
