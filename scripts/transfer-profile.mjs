import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { app, BrowserWindow, dialog, safeStorage } from 'electron'

import { TransferError, transferMessage, transferProfile } from './profile-snapshot.mjs'

const support = app.getPath('appData')
const source = path.join(support, 'MyCal')
const target = path.join(support, 'com.ahmedelgabri.mycal.tauri')
const binary = path.resolve(process.execPath, '../../../../MyCal Next.app/Contents/MacOS/mycal')
const guard =
  /** @type {{check:(dir:string,next:boolean,probe:boolean)=>string,trusted:()=>boolean, activate:(from:string,to:string)=>void}} */ (
    createRequire(import.meta.url)(path.join(process.resourcesPath, 'bin/channel.node'))
  )
const temporary = mkdtempSync(path.join(tmpdir(), 'mycal-transfer-'))
app.setName('MyCal')
app.setPath('userData', temporary)
app.setPath('sessionData', temporary)

// Read the file origin through Chromium, not by guessing at LevelDB's on-disk format.
async function preferences() {
  const storage = path.join(source, 'Local Storage')
  if (!existsSync(storage)) return {}
  cpSync(storage, path.join(temporary, 'Local Storage'), { recursive: true })
  const page = path.join(temporary, 'empty.html')
  writeFileSync(page, '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">')
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  try {
    await window.loadFile(page)
    const settings = /** @type {Record<string,string>} */ (
      await window.webContents.executeJavaScript('Object.fromEntries(Object.entries(localStorage))')
    )
    return settings
  } finally {
    window.destroy()
  }
}

/** @param {string} cipher */
async function rewrap(cipher) {
  const { result } = await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))
  if (!guard.trusted()) throw new TransferError('Cannot verify MyCal Next. Reinstall both signed apps.')
  // Only the destination app accesses its Keychain item. Never use arguments,
  // temporary files or environment variables to carry unsealed values.
  return execFileSync(binary, ['--seal-import'], { input: result, encoding: 'utf8', stdio: 'pipe' }).trim()
}

async function transfer() {
  await app.whenReady()
  const refusal = guard.check('', true, false)
  if (refusal !== '') throw new TransferError(refusal)
  if (existsSync(target)) throw new TransferError('MyCal Next already has a profile. No files were replaced.')
  if (!guard.trusted()) throw new TransferError('Install the signed MyCal Next beside MyCal before copying.')
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Cancel', 'Copy MyCal', 'Start Fresh'],
    defaultId: 0,
    cancelId: 0,
    message: 'Copy your MyCal setup to MyCal Next?',
    detail:
      'Copy accounts, calendars, and settings once. Allow Keychain access if prompted. You may need to sign in again. Remote edits affect both apps. Local settings stay separate and your login item will not change.',
  })
  if (response === 0) {
    process.exitCode = 1
    return
  }
  if (response === 1) await transferProfile(source, target, await preferences(), rewrap, guard.activate)
}

app.on('window-all-closed', () => {
  // Closing the hidden window must not interrupt the transfer.
})

/** @param {unknown} error */
function reportFailure(error) {
  dialog.showErrorBox('Transfer stopped', transferMessage(error))
  process.exitCode = 1
}

// oxlint-disable-next-line unicorn/prefer-top-level-await -- Electron must finish loading this module to emit ready.
void transfer()
  .catch(reportFailure)
  .finally(() => {
    rmSync(temporary, { recursive: true, force: true })
    app.exit(process.exitCode === 1 ? 1 : 0)
  })
