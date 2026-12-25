import path from 'node:path'

const contents = 'src-tauri/target/debug/bundle/macos/MyCal Tauri.app/Contents'
export const tauriBinary = path.join(contents, 'MacOS/mycal')
export const tauriCli = path.join(contents, 'Resources/bin/mycal-tauri')
