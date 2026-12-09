import { describe, expect, it } from '@effect/vitest'

import type { EventFields } from '../../shared/types'
import { decide } from './decide'
import { holds } from './guard'
import { classifyBlock, classifyOriginal, type BlockRead, type OriginalFacts, type OriginalRead } from './reads'
import { hashOf, storedTag, tagOf, type BlockTag, type Binding } from './tag'

const lunch: EventFields = {
  title: 'Lunch with Sam',
  start: '2026-12-01T12:00:00.000Z',
  end: '2026-12-01T13:00:00.000Z',
  allDay: false,
  busy: true,
  location: 'Cafe',
}
const shown: EventFields = { title: 'Busy', start: lunch.start, end: lunch.end, allDay: false, busy: true }
const binding: Binding = {
  sourceId: 'google:a@example.com/primary',
  id: 'lunch',
  uidh: hashOf('uid', 'lunch@example.com'),
  slot: '',
  series: '',
  mode: 'busy',
}
const tag: BlockTag = tagOf(binding, '"v1"')
const blockKey = { sourceId: 'icloud:p1/work', id: 'block.ics' }
const managed: BlockRead = { kind: 'managed', tag, fields: shown, etag: '"b1"' }
const live = (fields: EventFields, version = '"v1"'): OriginalRead => ({ kind: 'live', fields, version, observedAt: 0 })

describe('decide', () => {
  it('leaves a block that is gone, unmanaged or unknown alone, never recreating or writing it', () => {
    expect(decide(tag, { kind: 'gone' })).toEqual({ kind: 'observe', status: 'removed' })
    expect(decide(tag, { kind: 'unmanaged', reason: 'guests', etag: '"b1"' }, live(lunch))).toEqual({
      kind: 'observe',
      status: 'unmanaged-now',
    })
    expect(decide(tag, { kind: 'unknown', reason: '404' }, live(lunch)).kind).toBe('defer')
  })

  it('drops a plan when the block is bound to something else now', () => {
    const other = { ...tag, id: 'dinner' }
    expect(decide(tag, { ...managed, tag: other }, live(lunch))).toEqual({ kind: 'replan', tag: other })
  })

  it('copies the details for a Details block', () => {
    const details = { ...tag, mode: 'details' as const }
    expect(decide(details, { ...managed, tag: details }, live(lunch))).toMatchObject({
      kind: 'update',
      fields: { title: 'Lunch with Sam', location: 'Cafe' },
    })
  })

  it('waits for an original it cannot be sure of, and lets go of one that is itself a block', () => {
    expect(decide(tag, managed, { kind: 'unknown', reason: 'offline', observedAt: 0 }).kind).toBe('defer')
    expect(decide(tag, managed).kind).toBe('defer')
    expect(decide(tag, managed, { kind: 'tagged', observedAt: 0 })).toEqual({
      kind: 'observe',
      status: 'unmanaged-now',
    })
  })

  it('does nothing when the block shows the original as written, and resets it otherwise', () => {
    expect(decide(tag, managed, live(lunch))).toEqual({ kind: 'none' })
    const moved = { ...lunch, start: '2026-12-01T14:00:00.000Z', end: '2026-12-01T15:00:00.000Z' }
    expect(decide(tag, managed, live(moved, '"v2"'))).toEqual({
      kind: 'update',
      fields: { ...shown, start: moved.start, end: moved.end },
      tag: { ...tag, src: '"v2"' },
      etag: '"b1"',
    })
    // Someone renamed the block: the original wins.
    expect(decide(tag, { ...managed, fields: { ...shown, title: 'Mine' } }, live(lunch))).toMatchObject({
      kind: 'update',
      fields: shown,
    })
    // A change the block does not show needs no remote write: rewriting Busy blocks for hidden edits wastes quota and leaks timing.
    expect(decide(tag, managed, live({ ...lunch, title: 'Lunch' }, '"v3"'))).toEqual({ kind: 'none' })
  })

  it('deletes for a cancel or a decline, with the version it read', () => {
    expect(decide(tag, managed, { kind: 'cancelled', observedAt: 0 })).toEqual({
      kind: 'delete',
      reason: 'cancelled',
      tag,
      etag: '"b1"',
    })
    expect(decide(tag, managed, { kind: 'declined', observedAt: 0 })).toMatchObject({ reason: 'declined' })
  })
})

describe('classifyBlock', () => {
  const found = { kind: 'found' as const, etag: '"b1"', fields: shown, ordinary: true, stored: storedTag(tag) }
  it('manages only a plain event with a valid tag that names another event', () => {
    expect(classifyBlock(blockKey, found)).toEqual(managed)
    expect(classifyBlock(blockKey, { ...found, ordinary: false, why: 'has guests' })).toMatchObject({
      kind: 'unmanaged',
      reason: 'has guests',
    })
    expect(classifyBlock(blockKey, { ...found, stored: undefined }).kind).toBe('unmanaged')
    expect(classifyBlock(blockKey, { ...found, stored: { ...storedTag(tag), v: '9' } }).kind).toBe('unmanaged')
    const itself = tagOf({ ...binding, sourceId: blockKey.sourceId, id: blockKey.id }, '"v1"')
    expect(classifyBlock(blockKey, { ...found, stored: storedTag(itself) }).kind).toBe('unmanaged')
    expect(classifyBlock(blockKey, { kind: 'missing' })).toEqual({ kind: 'gone' })
  })
})

describe('classifyOriginal', () => {
  const series = { uidh: hashOf('uid', 'weekly@example.com'), slot: '2026-12-01T09:00:00.000Z', series: 'weekly' }
  const found: OriginalFacts = {
    kind: 'found',
    uid: 'weekly@example.com',
    slot: series.slot,
    series: 'weekly',
    tagged: false,
    fields: lunch,
    version: '"v1"',
  }
  it('reads the exact occurrence and nothing else', () => {
    expect(classifyOriginal(series, found, 5)).toEqual({ kind: 'live', fields: lunch, version: '"v1"', observedAt: 5 })
    expect(classifyOriginal(series, { ...found, uid: 'other@example.com' }, 5).kind).toBe('unknown')
    expect(classifyOriginal(series, { ...found, slot: '2026-12-08T09:00:00.000Z' }, 5).kind).toBe('unknown')
    expect(classifyOriginal(series, { ...found, series: 'other' }, 5).kind).toBe('unknown')
    expect(classifyOriginal(series, { ...found, uid: undefined }, 5).kind).toBe('unknown')
  })

  it('tells a cancel, a decline and a block apart', () => {
    const cancelled = { kind: 'cancelled' as const, slot: series.slot, series: 'weekly' }
    expect(classifyOriginal(series, { ...cancelled, uid: 'weekly@example.com' }, 5).kind).toBe('cancelled')
    expect(classifyOriginal(series, cancelled, 5).kind).toBe('cancelled')
    expect(classifyOriginal(series, { ...cancelled, slot: '' }, 5).kind).toBe('unknown')
    expect(classifyOriginal(series, { ...cancelled, uid: 'other@example.com' }, 5).kind).toBe('unknown')
    expect(classifyOriginal(series, { ...found, selfAnswer: 'declined' }, 5).kind).toBe('declined')
    expect(classifyOriginal(series, { ...found, tagged: true }, 5).kind).toBe('tagged')
  })

  it('counts a deleted occurrence only when the answer names it', () => {
    expect(classifyOriginal(series, { kind: 'missing', slot: series.slot }, 5).kind).toBe('cancelled')
    expect(classifyOriginal(series, { kind: 'missing', whole: true }, 5).kind).toBe('cancelled')
    expect(classifyOriginal(series, { kind: 'missing' }, 5).kind).toBe('unknown')
    expect(classifyOriginal({ ...series, slot: '', series: '' }, { kind: 'missing' }, 5).kind).toBe('cancelled')
  })
})

const keys = (count: number, prefix = 'b'): Set<string> =>
  new Set(Array.from({ length: count }, (_, i) => `${prefix}${i}`))

describe('holds', () => {
  const none = new Set<string>()
  it('lets a few deletes through and holds many, in one check or in a day', () => {
    expect(holds({ deletes: keys(1), recent: none, followed: 1 })).toBe(false)
    expect(holds({ deletes: keys(2), recent: none, followed: 2 })).toBe(false)
    expect(holds({ deletes: keys(3), recent: none, followed: 12 })).toBe(false)
    expect(holds({ deletes: keys(3), recent: none, followed: 11 })).toBe(true)
    expect(holds({ deletes: keys(10), recent: none, followed: 100 })).toBe(false)
    expect(holds({ deletes: keys(11), recent: none, followed: 100 })).toBe(true)
    expect(holds({ deletes: keys(6), recent: keys(5, 'r'), followed: 100 })).toBe(true)
    expect(holds({ deletes: keys(6), recent: keys(6), followed: 100 })).toBe(false)
    // While deletes wait for the user, any new delete joins them; consecutive small passes count toward the share limit too.
    expect(holds({ deletes: keys(1), recent: keys(3, 'h'), held: 3, followed: 100 })).toBe(true)
    expect(holds({ deletes: keys(2), recent: keys(2, 'r'), followed: 10 })).toBe(true)
  })
})
