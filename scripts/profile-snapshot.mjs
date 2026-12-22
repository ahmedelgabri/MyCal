import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** @typedef {(cipher: string) => Promise<string>} Rewrap */

// Only messages written for the dialog are safe to show. Lower-level errors
// can include private paths, malformed JSON or credential helper output.
export class TransferError extends Error {}

/** @param {unknown} error */
function diskFull(error) {
  return (
    error instanceof Error &&
    (('code' in error && error.code === 'ENOSPC') || ('errcode' in error && error.errcode === 13))
  )
}

/** @param {unknown} error */
export function transferMessage(error) {
  if (error instanceof TransferError) return error.message
  if (diskFull(error)) return 'Free up disk space on this Mac, then reopen MyCal Next to try again.'
  return 'Could not copy the profile. Check file permissions, free space and Keychain access.'
}

/** @param {unknown} value */
function secret(value) {
  if (typeof value !== 'string' || value === '') throw new TransferError('A stored credential is missing or invalid.')
  return value
}

/** @param {unknown} value @param {Rewrap} rewrap */
async function copyCredential(value, rewrap) {
  try {
    return secret(await rewrap(secret(value)))
  } catch (error) {
    if (error instanceof TransferError || diskFull(error)) throw error
    throw new TransferError(
      'Cannot copy a stored credential. Allow Keychain access for both signed apps and try again, or start fresh and sign in.',
    )
  }
}

/** @param {string} file @param {unknown} value */
const save = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 })

// Work on copies, including any committed transactions that are still in the WAL.
// Opening even a read-only SQLite connection on the original can create a shared-memory file.
/** @param {string} source @param {string} stage @param {Rewrap} rewrap */
async function transferDatabase(source, stage, rewrap) {
  for (const name of ['events.db', 'events.db-wal']) {
    const file = path.join(source, name)
    if (existsSync(file)) copyFileSync(file, path.join(stage, name))
  }
  const db = new DatabaseSync(path.join(stage, 'events.db'))
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw new TransferError('The copy of the Electron calendar database failed its integrity check.')
    if (
      db
        .prepare(`SELECT 1 FROM pending_writes UNION ALL SELECT 1 FROM block_deletes
      WHERE json_extract(data, '$.state') IS NOT 'confirmed' LIMIT 1`)
        .get()
    )
      throw new TransferError('Open MyCal and resolve unsent or uncertain changes before copying.')
    const counts = db.prepare(`SELECT (SELECT COUNT(*) FROM events) AS events,
      (SELECT COUNT(*) FROM calendars) AS calendars, (SELECT COUNT(*) FROM feeds) AS feeds,
      (SELECT COUNT(*) FROM block_records) AS blocks, (SELECT COUNT(*) FROM settings) AS settings`)
    const before = JSON.stringify(counts.get())
    const update = db.prepare('UPDATE feeds SET secret_url = ? WHERE source_id = ?')
    for (const row of db.prepare('SELECT source_id, secret_url FROM feeds').all()) {
      // oxlint-disable-next-line no-await-in-loop -- Keep only one unsealed secret in memory.
      update.run(await copyCredential(row.secret_url, rewrap), row.source_id)
    }
    if (before !== JSON.stringify(counts.get()) || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw new TransferError('The copied calendar database could not be verified.')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}

/** @param {unknown} value */
function identifier(value) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024 && !/\p{Cc}/u.test(value)
}

/** @param {unknown} key */
function eventKey(key) {
  return (
    key !== null &&
    typeof key === 'object' &&
    'id' in key &&
    identifier(key.id) &&
    'sourceId' in key &&
    identifier(key.sourceId)
  )
}

/** @param {string} file */
function readProfileFile(file) {
  const name = path.basename(file)
  const invalid = new TransferError(`Cannot read ${name}. Check the original profile in MyCal before trying again.`)
  const contents = readFileSync(file, 'utf8')
  let data
  try {
    data = /** @type {unknown} */ (JSON.parse(contents))
  } catch {
    throw invalid
  }
  if (name === 'accounts.json' || name === 'blocks.json') {
    if (!Array.isArray(data)) throw invalid
    const rows = /** @type {Record<string, unknown>[]} */ (data)
    const valid = rows.every((row) => {
      if (row === null || typeof row !== 'object') return false
      if (name === 'accounts.json')
        return identifier(row.id) && (row.provider === 'google' || row.provider === 'icloud') && identifier(row.email)
      return eventKey(row.source) && eventKey(row.target) && (row.mode === 'busy' || row.mode === 'details')
    })
    if (!valid) throw invalid
  }
  return data
}

/** @param {string} source @param {string} stage @param {Rewrap} rewrap */
async function transferFiles(source, stage, rewrap) {
  for (const name of ['blocks.json', 'calendars.json', 'notifications.json', 'menu-bar.json']) {
    const file = path.join(source, name)
    if (existsSync(file)) save(path.join(stage, name), readProfileFile(file))
  }
  const windowFile = path.join(source, 'window-state.json')
  if (existsSync(windowFile)) {
    const { bounds, maximized } =
      /** @type {{bounds:{x:number,y:number,width:number,height:number},maximized:boolean}} */ (
        readProfileFile(windowFile)
      )
    const { x, y, width, height } = bounds
    if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0 || typeof maximized !== 'boolean')
      throw new TransferError('MyCal window settings could not be read.')
    save(path.join(stage, '.window-state.json'), {
      main: {
        x,
        y,
        prev_x: x,
        prev_y: y,
        width,
        height,
        maximized,
        visible: false,
        decorated: true,
        fullscreen: false,
      },
    })
  }
  for (const name of ['accounts.json', 'google-client.json']) {
    const file = path.join(source, name)
    if (!existsSync(file)) continue
    const data = /** @type {{secret:unknown}|{secret:unknown}[]} */ (readProfileFile(file))
    if (name === 'google-client.json' && (data === null || typeof data !== 'object' || Array.isArray(data)))
      throw new TransferError('Invalid google-client.json. Check Google settings in MyCal before trying again.')
    for (const entry of Array.isArray(data) ? data : [data]) {
      // oxlint-disable-next-line no-await-in-loop -- Serialize Keychain requests.
      entry.secret = await copyCredential(entry.secret, rewrap)
    }
    save(path.join(stage, name), data)
  }
}

/** @param {Record<string, string>} preferences */
function nextPreferences(preferences) {
  const imported = { ...preferences }
  if (imported.settings !== undefined) {
    // The renderer applies this preference at startup. Only Stable should keep its login registration.
    const settings = /** @type {Record<string, unknown>} */ (JSON.parse(imported.settings))
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings))
      throw new TransferError('Cannot read MyCal settings. Check Settings in MyCal before trying again.')
    delete settings.openAtLogin
    imported.settings = JSON.stringify(settings)
  }
  return imported
}

/** @param {string} source @param {string} destination @param {Record<string,string>} preferences @param {Rewrap} rewrap @param {typeof renameSync} [activate] */
export async function transferProfile(source, destination, preferences, rewrap, activate = renameSync) {
  if (existsSync(destination))
    throw new TransferError(
      'The Next profile already exists. Transfer requires a new profile and cannot merge or replace existing data.',
    )
  if (!existsSync(path.join(source, 'events.db'))) throw new TransferError('No MyCal calendar database was found.')
  const checkClosed = () => {
    if (existsSync(path.join(source, 'mycal.sock')))
      throw new TransferError(
        'The Electron profile may still be in use. Choose Quit MyCal Completely from the menu bar before transferring.',
      )
  }
  checkClosed()
  const stage = mkdtempSync(destination + '.transfer-')
  try {
    await transferDatabase(source, stage, rewrap)
    await transferFiles(source, stage, rewrap)
    save(path.join(stage, 'window-import.json'), nextPreferences(preferences))
    checkClosed()
    if (existsSync(destination))
      throw new TransferError('A Next profile appeared during the transfer. Nothing was replaced.')
    activate(stage, destination)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
