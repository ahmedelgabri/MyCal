import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'

// Keep shared code out of the entry files so their size budgets still measure changes to each entry.
const experimental = { chunkOptimization: { avoidRedundantChunkLoads: false } }

export default defineConfig({
  main: {
    build: { target: 'node24', minify: true, rolldownOptions: { experimental } },
  },
  preload: {
    build: {
      target: 'node24',
      minify: true,
      rolldownOptions: {
        // Sandboxed preload scripts cannot be ES modules.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [tailwindcss()],
    build: {
      target: 'chrome144',
      cssTarget: 'chrome144',
      modulePreload: { polyfill: false },
      minify: true,
      rolldownOptions: {
        experimental,
        // @effect/atom-react marks its files "use client" for server-rendering frameworks. MyCal has no
        // server, and the bundler would warn once per file that it drops the mark.
        onLog(level, log, handler) {
          if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log)
        },
      },
    },
  },
})
