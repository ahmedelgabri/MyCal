import { defineConfig } from '@playwright/test'

const port = 6195
const baseURL = `http://127.0.0.1:${port}/MyCal/`

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.site.ts',
  forbidOnly: true,
  reporter: 'list',
  use: { baseURL },
  webServer: {
    command: `pnpm exec vite preview site --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
  },
})
