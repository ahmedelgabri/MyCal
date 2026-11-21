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
      resolve: { alias: { '@': path.resolve(import.meta.dirname, '../src/renderer') } },
    }),
}

export default config
