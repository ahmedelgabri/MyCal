import { defineConfig } from '@playwright/test'

/** Runs the cold-start benchmark in scripts/measure/ against the built app. */
export default defineConfig({
  testDir: 'scripts/measure',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 300_000,
  forbidOnly: true,
  reporter: 'list',
})
