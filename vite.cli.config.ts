import { defineConfig } from 'vite'

// The `mycal` command as one file that MyCal's own Node runs, outside the app's archive.
export default defineConfig({
  build: {
    outDir: 'out/cli',
    emptyOutDir: true,
    ssr: 'src/cli/mycal.ts',
    target: 'node24',
    rolldownOptions: { output: { entryFileNames: 'mycal.mjs', format: 'es' } },
  },
  // Everything goes into the one file; only Node's own modules are left out.
  ssr: { noExternal: true },
})
