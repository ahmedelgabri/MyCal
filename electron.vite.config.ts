import path from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        // Sandboxed preload scripts cannot be ES modules.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [tailwindcss()],
    // The alias shadcn's copied components import from.
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src/renderer') } },
    build: {
      rolldownOptions: {
        // TanStack Query marks its files "use client" for server-rendering frameworks. MyCal has no
        // server, and the bundler would warn once per file that it drops the mark.
        onLog(level, log, handler) {
          if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log)
        },
      },
    },
  },
})
