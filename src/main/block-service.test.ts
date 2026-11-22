import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createBlockService, type Writer } from './block-service'
import { createLinkStore } from './blocks'

const writer = (deleteEvent: Writer['delete']): Writer => ({
  create: async () => {
    throw new Error('Not used')
  },
  update: async () => {
    throw new Error('Not used')
  },
  move: async () => {
    throw new Error('Not used')
  },
  delete: deleteEvent,
})

const deletes = writer(async () => {
  // Deleted.
})
const refuses = writer(async () => {
  throw new Error('No connection')
})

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

  it('keeps the link of a block it could not delete, so that block can still be removed', async () => {
    const links = createLinkStore(path.join(dir, 'links.json'))
    const source = { sourceId: 'mac:home', id: 'dentist@1' }
    await Effect.runPromise(links.add({ source, target: { sourceId: 'work/team', id: 'b1' }, mode: 'busy' }))
    await Effect.runPromise(links.add({ source, target: { sourceId: 'me/me', id: 'b2' }, mode: 'busy' }))
    const blocks = createBlockService(links, meRefuses)

    const warnings = await blocks.forget(source, '2026-11-23T09:00:00Z')

    expect(warnings).toEqual(['A block on another calendar could not be deleted: No connection'])
    expect((await Effect.runPromise(links.list())).map((link) => link.target.id)).toEqual(['b2'])
  })
})
