import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** @typedef {(cipher: string) => Promise<string>} Rewrap */

// Only messages written for the dialog are safe to show. Lower-level errors
// can include private paths, malformed JSON or credential helper output.
export class TransferError extends Error {}

/** @param {unknown} error */
export function transferMessage(error) {
  return error instanceof TransferError
    ? error.message
    : 'Could not copy the profile. Check file permissions, free space and Keychain access.'
}

/** @param {unknown} value */
function secret(value) {
  if (typeof value !== 'string' || value === '') throw new TransferError('A stored credential is missing or invalid.')
  return value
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
      update.run(secret(await rewrap(secret(row.secret_url))), row.source_id)
    }
    if (before !== JSON.stringify(counts.get()) || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw new TransferError('The copied calendar database could not be verified.')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}

/** @param {string} source @param {string} stage @param {Rewrap} rewrap */
async function transferFiles(source, stage, rewrap) {
  for (const name of ['blocks.json', 'calendars.json', 'notifications.json', 'menu-bar.json']) {
    const file = path.join(source, name)
    if (existsSync(file)) save(path.join(stage, name), JSON.parse(readFileSync(file, 'utf8')))
  }
  const windowFile = path.join(source, 'window-state.json')
  if (existsSync(windowFile)) {
    const { bounds, maximized } =
      /** @type {{bounds:{x:number,y:number,width:number,height:number},maximized:boolean}} */ (
        JSON.parse(readFileSync(windowFile, 'utf8'))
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
    const data = /** @type {{secret:unknown}|{secret:unknown}[]} */ (JSON.parse(readFileSync(file, 'utf8')))
    if ((name === 'accounts.json') !== Array.isArray(data)) throw new TransferError('Invalid account data.')
    if (Array.isArray(data) && !data.every((entry) => 'id' in entry && 'provider' in entry && 'email' in entry))
      throw new TransferError('Invalid account data.')
    for (const entry of Array.isArray(data) ? data : [data]) {
      // oxlint-disable-next-line no-await-in-loop -- Serialize Keychain requests.
      entry.secret = secret(await rewrap(secret(entry.secret)))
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
