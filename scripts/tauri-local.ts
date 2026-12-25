import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

import { run } from '@tauri-apps/cli'

// Rust reads the client at compile time. Do not copy other local variables to the build.
const keys = ['MAIN_VITE_GOOGLE_CLIENT_ID', 'MAIN_VITE_GOOGLE_CLIENT_SECRET']
const loadLocal = keys.some((key) => process.env[key] === undefined) && existsSync('.env.local')
const local = loadLocal ? parseEnv(readFileSync('.env.local', 'utf8')) : {}
for (const key of keys) {
  const value = local[key]
  if (value !== undefined) process.env[key] ??= value
}

await run(process.argv.slice(2))
