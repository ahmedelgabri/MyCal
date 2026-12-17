/// <reference types="electron-vite/node" />

// Values electron-vite embeds at build time, not the environment of the running app.
interface ImportMetaEnv {
  readonly MAIN_VITE_COMMIT?: string
  readonly MAIN_VITE_RELEASE?: string
  readonly MAIN_VITE_GOOGLE_CLIENT_ID?: string
  readonly MAIN_VITE_GOOGLE_CLIENT_SECRET?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
