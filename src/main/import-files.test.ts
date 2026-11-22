import { mkdtemp, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { ImportFailed } from '../shared/errors'
import { readImportFile } from './import-files'

const fileWith = async (name: string, write: (file: string) => Promise<void>): Promise<string> => {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'mycal-import-')), name)
  await write(file)
  return file
}

it.effect('fails with ImportFailed, naming the file, when it is not a calendar, too large or gone', () =>
  Effect.gen(function* () {
    const notCalendar = yield* Effect.promise(async () =>
      fileWith('notes.ics', async (file) => writeFile(file, 'shopping list')),
    )
    const huge = yield* Effect.promise(async () =>
      fileWith('huge.ics', async (file) => {
        await writeFile(file, '')
        await truncate(file, 21 * 1024 * 1024)
      }),
    )
    const failures = yield* Effect.forEach([notCalendar, huge, '/nowhere/gone.ics'], (file) =>
      Effect.flip(readImportFile(file)),
    )
    expect(failures.every((failure) => failure instanceof ImportFailed)).toBe(true)
    expect(failures.map((failure) => failure.file)).toEqual(['notes.ics', 'huge.ics', 'gone.ics'])
    expect(failures[1]?.message).toBe('huge.ics is too large to be a calendar.')
  }),
)
