import path from 'node:path'

const contents = 'src-tauri/target/debug/bundle/macos/MyCal Next.app/Contents'
export const tauriBinary = path.join(contents, 'MacOS/mycal')
export const tauriCli = path.join(contents, 'Resources/bin/mycal-next')
