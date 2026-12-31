import { defineConfig } from '@playwright/test';

/** The built app in a real browser, against the real server. Each test makes its own people. */
export default defineConfig({
  testDir: 'screens',
  fullyParallel: true,
  workers: 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['line'], ['json', { outputFile: 'results.json' }]],
  use: {
    // Another copy of the app can be tested too, for example the finished images.
    baseURL: process.env.APP_URL ?? 'http://localhost:5273',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=fps=5'] },
  },
  projects: [
    { name: 'chromium', testIgnore: ['4-*', '5-*'] },
    // Each call locks and draws several pictures at once, which is work for a whole computer.
    { name: 'calls', testMatch: '4-*', workers: 2 },
    // The small browser of the others refuses every notification. This is the whole one, also without a window.
    { name: 'later', testMatch: '5-*', use: { channel: 'chromium' } },
  ],
});
