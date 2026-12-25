import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  define: {
    'import.meta.calendarCommand': JSON.stringify('mycal-tauri'),
    'import.meta.env.MYCAL_WEBKIT': JSON.stringify('true'),
  },
  root: 'src/renderer',
  plugins: [
    tailwindcss(),
    {
      name: 'mycal-webview',
      transform(code, id) {
        if (!id.endsWith('/renderer/main.tsx')) return
        const smoke = mode === 'test' ? "import '../../e2e/tauri-webview';\n" : ''
        if (mode === 'playwright') return "import '../../e2e/webkit-bridge';\n" + code
        return "import './tauri';\n" + smoke + code
      },
      transformIndexHtml(html) {
        return html.replace("default-src 'self';", "default-src 'self'; connect-src 'self' ipc: http://ipc.localhost;")
      },
    },
  ],
  build: {
    outDir: mode === 'playwright' || mode === 'test' ? `../../src-tauri/target/${mode}` : '../../src-tauri/target/web',
    emptyOutDir: true,
    target: 'safari17',
    cssTarget: 'safari17',
    modulePreload: { polyfill: false },
    rolldownOptions: {
      experimental: { chunkOptimization: { avoidRedundantChunkLoads: false } },
      onLog(level, log, handler) {
        if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log)
      },
    },
  },
}))
