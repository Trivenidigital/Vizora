import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-tests',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  outputDir: '../test-results/display',
  reporter: 'list',
});
