import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { Offline } from '../shared/errors'
import { findUpdate } from './updates'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`
const from = (version: string): Parameters<typeof findUpdate>[0] => ({
  current: '0.2.0-412.g1a2b3c4',
  cask: Effect.succeed(cask(version)),
  viaHomebrew: false,
})

const offline = Effect.fail(new Offline({ message: 'offline' }))

it.effect('finds a newer release in the cask, with its release page', () =>
  Effect.gen(function* () {
    expect(yield* findUpdate(from('0.2.0-413.gabcdef1'))).toEqual({
      version: '0.2.0-413.gabcdef1',
      url: 'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.2.0-413.gabcdef1',
    })
  }),
)

it.effect('offers a token-free upgrade command for Homebrew installs', () =>
  Effect.gen(function* () {
    const update = yield* findUpdate({ ...from('0.2.0-413.gabcdef1'), viaHomebrew: true })
    expect(update?.command).toBe('brew upgrade --cask ahmedelgabri/tap/mycal')
  }),
)

it.effect('finds nothing when the cask is not newer, or cannot be read', () =>
  Effect.gen(function* () {
    expect(yield* findUpdate(from('0.2.0-412.g1a2b3c4'))).toBeNull()
    expect(yield* findUpdate({ ...from(''), cask: offline })).toBeNull()
  }),
)
