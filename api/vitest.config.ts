import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.spec.ts'],
    globalSetup: './test/template.ts',
    // Each file copies the empty database for itself (test/world.ts), so files run side by side.
    maxWorkers: 3,
    testTimeout: 15_000,
    hookTimeout: 30_000,
    env: { COOKIE_SECURE: 'true', RUN_JOBS: 'false', FILES_PATH: '/tmp/winky-files' },
  },
});
