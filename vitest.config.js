import { defineConfig } from 'vitest/config';
import { WORKERS } from './test/helpers/env.js';

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    globalSetup: ['test/helpers/global-setup.js'],
    setupFiles: ['test/helpers/setup.js'],
    pool: 'forks',
    poolOptions: { forks: { minForks: 1, maxForks: WORKERS } },
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
