import { defineConfig } from '@playwright/test'

/** Checks the packaged app from `pnpm dist`. The other end-to-end tests run the built code, not the package. */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.packaged.ts',
  workers: 1,
  timeout: 60_000,
  forbidOnly: true,
  reporter: 'list',
})
