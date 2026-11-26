import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { Offline } from '../shared/errors'
import { createBlockService, type Writer } from './block-service'
import { createLinkStore } from './blocks'

const unused = Effect.die(new Error('Not used'))
const writer = (deleteEvent: Writer['delete']): Writer => ({
  create: () => unused,
  update: () => unused,
  move: () => unused,
  delete: deleteEvent,
})

const deletes = writer(() => Effect.void)
const refuses = writer(() => Effect.fail(new Offline({ message: 'No connection' })))

/** Every calendar deletes its block but "me/me", which has no connection. */
const meRefuses = (sourceId: string): Writer => (sourceId === 'me/me' ? refuses : deletes)

describe('deleting an original with blocks', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-blocks-'))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it.effect('keeps the link of a block it could not delete, so that block can still be removed', () =>
    Effect.gen(function* () {
      const links = createLinkStore(path.join(dir, 'links.json'))
      const source = { sourceId: 'mac:home', id: 'dentist@1' }
      yield* links.add({ source, target: { sourceId: 'work/team', id: 'b1' }, mode: 'busy' })
      yield* links.add({ source, target: { sourceId: 'me/me', id: 'b2' }, mode: 'busy' })
      const blocks = createBlockService(links, meRefuses)

      const warnings = yield* blocks.forget(source, '2026-11-23T09:00:00Z')

      expect(warnings).toEqual(['A block on another calendar could not be deleted: No connection'])
      expect((yield* links.list()).map((link) => link.target.id)).toEqual(['b2'])
    }),
  )
})
