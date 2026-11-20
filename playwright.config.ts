import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  // Each test has its own profile and its own stand-ins, so two can run at once. A laptop is in use
  // meanwhile, and the panning tests depend on timing. CI asks for three: its runner has three cores and
  // nothing else to do.
  workers: 2,
  timeout: 60_000,
  forbidOnly: true,
  reporter: 'list',
})
