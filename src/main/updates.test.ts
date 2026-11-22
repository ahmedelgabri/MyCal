import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { Offline } from '../shared/errors'
import { findUpdate } from './updates'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`
const from = (version: string, viaHomebrew = false): Parameters<typeof findUpdate>[0] => ({
  current: '0.2.0-412.g1a2b3c4',
  cask: Effect.succeed(cask(version)),
  viaHomebrew,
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

it.effect('gives the Homebrew command only to an install made with Homebrew', () =>
  Effect.gen(function* () {
    expect(yield* findUpdate(from('0.2.0-413.gabcdef1', true))).toMatchObject({
      command: 'HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew upgrade --cask ahmedelgabri/tap/mycal',
    })
  }),
)

it.effect('finds nothing when the cask is not newer, or cannot be read', () =>
  Effect.gen(function* () {
    expect(yield* findUpdate(from('0.2.0-412.g1a2b3c4'))).toBeNull()
    expect(yield* findUpdate({ ...from(''), cask: offline })).toBeNull()
  }),
)
