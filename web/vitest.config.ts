import { defineConfig } from 'vitest/config';

/** The part of the app that runs on a device, against the real server. */
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.spec.ts'],
    maxWorkers: 2,
    // Each test has people of its own, so they can run side by side.
    sequence: { concurrent: true },
    maxConcurrency: 4,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
