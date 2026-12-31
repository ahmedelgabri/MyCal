import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { blockFields } from '../shared/block-fields'
import type { EventFields } from '../shared/types'
import { createLinkStore } from './blocks'

const fields = {
  title: 'Dentist',
  start: '2026-11-18T13:00:00.000Z',
  end: '2026-11-18T14:00:00.000Z',
  allDay: false,
  busy: false,
  location: 'Clinic',
  description: 'Bring card',
} satisfies EventFields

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

  it('retires old Mac links in both directions without losing account links', async () => {
    const source = { sourceId: 'google:me/work', id: 'one' }
    const target = { sourceId: 'icloud:me/home', id: 'two' }
    const mac = { sourceId: 'mac:home', id: 'old' }
    const kept = { source, target, mode: 'busy' } as const
    await fs.writeFile(file, JSON.stringify([{ ...kept, target: mac }, { ...kept, source: mac }, kept]))
    const store = createLinkStore(file)
    expect(await Effect.runPromise(store.list())).toEqual([kept])
    await Effect.runPromise(store.retire(kept))
    expect((await fs.readFile(file, 'utf8')).trim()).toBe('[]')
  })

  it('drops the links to and from the calendars of a removed account', async () => {
    const store = createLinkStore(file)
    const home = { sourceId: 'icloud:me/home', id: 'k@1' }
    await Effect.runPromise(store.add({ source: { sourceId: 'google:me/work', id: 'w1' }, target: home, mode: 'busy' }))
    await Effect.runPromise(
      store.add({ source: home, target: { sourceId: 'google:me/primary', id: 'b1' }, mode: 'busy' }),
    )
    await Effect.runPromise(
      store.add({ source: home, target: { sourceId: 'google:other/primary', id: 'b2' }, mode: 'busy' }),
    )

    await Effect.runPromise(store.removeAccount('google:me'))

    expect((await Effect.runPromise(store.list())).map((link) => link.target.id)).toEqual(['b2'])
  })

  it('finds links by original and drops them with either event', async () => {
    const store = createLinkStore(file)
    const source = { sourceId: 'work/primary', id: 'w1' }
    await Effect.runPromise(store.add({ source, target: { sourceId: 'icloud:me/home', id: 'k@1' }, mode: 'busy' }))
    await Effect.runPromise(store.add({ source, target: { sourceId: 'me/me', id: 'b2' }, mode: 'details' }))

    expect((await Effect.runPromise(store.forSource(source))).map((l) => l.target.id)).toEqual(['k@1', 'b2'])

    await Effect.runPromise(store.removeEvent({ sourceId: 'me/me', id: 'b2' }))
    expect(await Effect.runPromise(store.forSource(source))).toHaveLength(1)
    await Effect.runPromise(store.removeEvent(source))
    expect(await Effect.runPromise(createLinkStore(file).list())).toEqual([])
  })
})
