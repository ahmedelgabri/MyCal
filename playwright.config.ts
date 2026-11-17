import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  // One Electron window at a time keeps runs stable on a laptop and on CI.
  workers: 1,
  timeout: 60_000,
  forbidOnly: true,
  reporter: 'list',
})
