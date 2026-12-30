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
    baseURL: 'http://localhost:5273',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
  projects: [{ name: 'chromium' }],
});
