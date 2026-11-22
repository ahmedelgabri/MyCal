import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { expect, it } from '@effect/vitest'
import { Effect, Option, Schema } from 'effect'

import { StoreFailed } from '../shared/errors'
import { readJson } from './json-file'

const Prefs = Schema.Struct({ enabled: Schema.Boolean })

it.effect('reads a JSON file of the shape asked for; no file is none, any other shape is StoreFailed', () =>
  Effect.gen(function* () {
    const folder = yield* Effect.promise(async () => mkdtemp(path.join(tmpdir(), 'mycal-json-')))
    const file = (name: string, text: string): Effect.Effect<string> =>
      Effect.promise(async () => {
        await writeFile(path.join(folder, name), text)
        return path.join(folder, name)
      })
    const good = yield* file('good.json', '{"enabled":false}')
    const wrongShape = yield* file('wrong.json', '{"enabled":"yes"}')
    const notJson = yield* file('broken.json', '{"enab')
    const read = yield* readJson(good, Prefs)
    const none = yield* readJson(path.join(folder, 'none.json'), Prefs)
    const wrong = yield* Effect.flip(readJson(wrongShape, Prefs))
    const broken = yield* Effect.flip(readJson(notJson, Prefs))
    expect(read).toEqual(Option.some({ enabled: false }))
    expect(none).toEqual(Option.none())
    expect(wrong).toBeInstanceOf(StoreFailed)
    expect(broken).toBeInstanceOf(StoreFailed)
  }),
)
