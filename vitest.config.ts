import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html', 'json-summary'],
      exclude: [
        '**/*.{css,json}',
        '.storybook/**',
        'e2e/**',
        '**/*.stories.tsx',
        'src/renderer/design/**',
        '**/*-story.ts',
        '**/story-*.{ts,tsx}',
      ],
    },
    projects: [
      // The code of Rune that experiments/rune/vendor.sh fetches has tests for another runner.
      { test: { name: 'unit', exclude: [...configDefaults.exclude, 'experiments/rune/vendor/**'] } },
      {
        plugins: [storybookTest({ storybookScript: 'pnpm storybook' })],
        test: {
          name: 'storybook',
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
})
