import type { StorybookConfig } from '@storybook/react-vite'
import tailwindcss from '@tailwindcss/vite'
import { mergeConfig } from 'vite'

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/renderer/**/*.stories.tsx', '../site/src/**/*.stories.tsx'],
  core: { disableTelemetry: true },
  // Designs not built yet, in plain HTML: the page "Design/Drafts" shows them, here and on the published site.
  staticDirs: [{ from: '../docs/design', to: '/design' }],
  // The renderer's part of electron.vite.config.ts: Storybook does not read that file.
  viteFinal: (vite) =>
    mergeConfig(vite, {
      plugins: [tailwindcss()],
      // Without this the build rewrites light-dark() for older browsers, into a form that follows only
      // macOS and that the toolbar's light and dark cannot steer.
      build: { cssTarget: 'chrome140' },
    }),
}

export default config
