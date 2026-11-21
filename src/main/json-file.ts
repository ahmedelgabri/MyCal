import fs from 'node:fs/promises'
import path from 'node:path'

export interface JsonFile<T> {
  read: () => Promise<T>
  /** Reads the file, changes it and writes it back. Changes run one after another, so none is lost. */
  update: (change: (current: T) => T | Promise<T>) => Promise<void>
}

/** A JSON file that `empty` stands in for until the first write. `mode` sets who may read it. */
export function createJsonFile<T>(file: string, empty: T, mode?: number): JsonFile<T> {
  let last: Promise<unknown> = Promise.resolve()

  async function read(): Promise<T> {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as T
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
      throw error
    }
  }

  async function write(value: T): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true })
    // Write then rename so a crash never leaves a half-written file.
    const tmp = `${file}.tmp`
    await fs.writeFile(tmp, JSON.stringify(value, null, 2), mode === undefined ? undefined : { mode })
    await fs.rename(tmp, file)
  }

  return {
    read,
    async update(change) {
      const next = last.then(async () => write(await change(await read())))
      // A change that fails does not stop the ones after it.
      last = next.catch(() => null)
      return next
    },
  }
}
