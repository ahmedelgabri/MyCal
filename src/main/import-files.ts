import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

import type { ImportFile } from '../shared/types'
import { readImport } from './feeds/import'

/** Far more than a calendar of many years; a larger file is something else with this ending. */
const MAX_BYTES = 20 * 1024 * 1024

let waiting: string | undefined
let announce: (() => void) | undefined

/** A file opened from Finder. MyCal can still be starting then, so the file waits until the window takes it. */
export function fileOpened(file: string): void {
  waiting = file
  announce?.()
}

export function onFileOpened(listener: () => void): void {
  announce = listener
}

export async function readImportFile(file: string): Promise<ImportFile> {
  if ((await stat(file)).size > MAX_BYTES) throw new Error(`${path.basename(file)} is too large to be a calendar.`)
  return { name: path.basename(file), events: readImport(await readFile(file, 'utf8')) }
}

/** The file opened from Finder, once; null when there is none. */
export async function takeOpenedFile(): Promise<ImportFile | null> {
  const file = waiting
  waiting = undefined
  return file === undefined ? null : readImportFile(file)
}
