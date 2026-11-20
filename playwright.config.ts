import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  // Each test has its own profile and its own stand-ins, so two can run at once. More windows than that
  // compete for the CPU, and the panning tests depend on timing.
  workers: 2,
  timeout: 60_000,
  forbidOnly: true,
  reporter: 'list',
})
