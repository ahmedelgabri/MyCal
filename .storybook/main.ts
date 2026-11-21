import path from 'node:path'

import type { StorybookConfig } from '@storybook/react-vite'
import tailwindcss from '@tailwindcss/vite'
import { mergeConfig } from 'vite'

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/renderer/**/*.stories.tsx'],
  core: { disableTelemetry: true },
  // The renderer's part of electron.vite.config.ts: Storybook does not read that file.
  viteFinal: (vite) =>
    mergeConfig(vite, {
      plugins: [tailwindcss()],
      // Without this the build rewrites light-dark() for older browsers, into a form that follows only
      // macOS and that the toolbar's light and dark cannot steer.
      build: { cssTarget: 'chrome140' },
      resolve: { alias: { '@': path.resolve(import.meta.dirname, '../src/renderer') } },
    }),
}

export default config
