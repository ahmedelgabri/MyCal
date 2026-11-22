import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { CalendarEvent, EventFields } from '../shared/types'
import { annotateBlocks, blockFields, createLinkStore } from './blocks'

const fields = {
  title: 'Dentist',
  start: '2026-11-18T13:00:00.000Z',
  end: '2026-11-18T14:00:00.000Z',
  allDay: false,
  busy: false,
  location: 'Clinic',
  description: 'Bring card',
} satisfies EventFields

const event = (sourceId: string, id: string): CalendarEvent => ({
  ...fields,
  id,
  sourceId,
  busy: true,
  recurring: false,
  editable: true,
})

describe('blockFields', () => {
  it('shows only "Busy" and the time in busy mode', () => {
    expect(blockFields(fields, 'busy')).toEqual({
      title: 'Busy',
      start: fields.start,
      end: fields.end,
      allDay: false,
      busy: true,
    })
  })

  it('copies the details and always blocks time in details mode', () => {
    expect(blockFields(fields, 'details')).toMatchObject({ title: 'Dentist', location: 'Clinic', busy: true })
  })
})

describe('annotateBlocks', () => {
  const link = {
    source: { sourceId: 'work/primary', id: 'w1' },
    target: { sourceId: 'me/me', id: 'b1' },
    mode: 'busy' as const,
  }

  it('makes blocks read-only and lists them on the original', () => {
    const [original, block, other] = annotateBlocks(
      [event('work/primary', 'w1'), event('me/me', 'b1'), event('me/me', 'x')],
      [link],
    )
    expect(original?.blocks).toEqual([{ ...link.target, mode: 'busy' }])
    expect(block).toMatchObject({ blockOf: link.source, editable: false })
    expect(other).not.toHaveProperty('blockOf')
  })
})

describe('link store', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-links-'))
    file = path.join(dir, 'links.json')
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('keeps every link added at once', async () => {
    const store = createLinkStore(file)
    const source = { sourceId: 'work/primary', id: 'w1' }
    const ids = Array.from({ length: 10 }, (_, i) => `b${i}`)
    await Promise.all(
      ids.map(async (id) => Effect.runPromise(store.add({ source, target: { sourceId: 'me/me', id }, mode: 'busy' }))),
    )

    expect((await Effect.runPromise(store.forSource(source))).map((l) => l.target.id).toSorted()).toEqual(ids)
  })

  it('drops the links to and from the calendars of a removed account', async () => {
    const store = createLinkStore(file)
    const mac = { sourceId: 'mac:home', id: 'k@1' }
    await Effect.runPromise(store.add({ source: { sourceId: 'google:me/work', id: 'w1' }, target: mac, mode: 'busy' }))
    await Effect.runPromise(
      store.add({ source: mac, target: { sourceId: 'google:me/primary', id: 'b1' }, mode: 'busy' }),
    )
    await Effect.runPromise(
      store.add({ source: mac, target: { sourceId: 'google:other/primary', id: 'b2' }, mode: 'busy' }),
    )

    await Effect.runPromise(store.removeAccount('google:me'))

    expect((await Effect.runPromise(store.list())).map((link) => link.target.id)).toEqual(['b2'])
  })

  it('finds links by original, follows renamed blocks, and drops them with either event', async () => {
    const store = createLinkStore(file)
    const source = { sourceId: 'work/primary', id: 'w1' }
    await Effect.runPromise(store.add({ source, target: { sourceId: 'mac:home', id: 'k@1' }, mode: 'busy' }))
    await Effect.runPromise(store.add({ source, target: { sourceId: 'me/me', id: 'b2' }, mode: 'details' }))

    await Effect.runPromise(
      store.renameTargets([{ from: { sourceId: 'mac:home', id: 'k@1' }, to: { sourceId: 'mac:home', id: 'k@2' } }]),
    )
    expect((await Effect.runPromise(store.forSource(source))).map((l) => l.target.id)).toEqual(['k@2', 'b2'])

    await Effect.runPromise(store.removeEvent({ sourceId: 'me/me', id: 'b2' }))
    expect(await Effect.runPromise(store.forSource(source))).toHaveLength(1)
    await Effect.runPromise(store.removeEvent(source))
    expect(await Effect.runPromise(createLinkStore(file).list())).toEqual([])
  })
})
