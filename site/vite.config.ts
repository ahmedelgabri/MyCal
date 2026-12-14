import tailwindcss from '@tailwindcss/vite'
import { constUndefined } from 'effect/Function'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { defineConfig } from 'vite'

import { Marketing } from './src/Marketing'

export default defineConfig({
  base: '/MyCal/',
  publicDir: '../docs/brand',
  plugins: [
    tailwindcss(),
    {
      name: 'mycal-homepage',
      transformIndexHtml(html) {
        const page = createElement(Marketing, { theme: 'classic', onThemeChange: constUndefined })
        return html.replace('<div id="root"></div>', () => `<div id="root">${renderToString(page)}</div>`)
      },
    },
  ],
  build: {
    // Preserve light-dark() as in Storybook, so themes follow the page's color scheme.
    cssTarget: 'chrome140',
    // The page uses ordinary React hydration, not React Server Components.
    rolldownOptions: { checks: { moduleLevelDirective: false } },
  },
})
