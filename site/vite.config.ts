import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/MyCal/',
  publicDir: '../docs/brand',
  plugins: [tailwindcss()],
  build: {
    // Preserve light-dark() as in Storybook, so themes follow the page's color scheme.
    cssTarget: 'chrome140',
    // This is a client-only page. The components' "use client" directives have no effect here.
    rolldownOptions: { checks: { moduleLevelDirective: false } },
  },
})
