import { describe, expect, it } from '@effect/vitest'

import { bindsTo, fromGoogle, hashOf, readTag, storedTag, tagOf, toGoogle, type Binding } from './tag'

const binding: Binding = {
  sourceId: 'google:a@example.com/primary',
  id: 'evt1_20261201T100000Z',
  uidh: hashOf('uid', 'abc123@google.com'),
  slot: '2026-12-01T10:00:00.000Z',
  series: 'evt1',
  mode: 'busy',
}

describe('hashOf', () => {
  // Fixed: another Mac must compute the same hash from the same text.
  it('hashes the kind and the text with SHA-256, as UTF-8', () => {
    expect(hashOf('cal', 'google:a@example.com/primary')).toBe('3cdec7ce39c4ade6d6ba9a913aefa59f')
    expect(hashOf('uid', 'abc123@google.com')).toBe('8b919c5471338790e298b8b52b530f48')
    expect(hashOf('uid', 'ünï')).toBe('348abc8a5b09323c8bc3a07951c02883')
  })
})

describe('readTag', () => {
  it('reads back what a Google event stores', () => {
    const tag = tagOf(binding, '"etag-7"')
    expect(readTag(fromGoogle({ other: 'kept', ...toGoogle(tag) }))).toEqual({ kind: 'tag', tag })
    expect(bindsTo(tag, binding)).toBe(true)
    expect(bindsTo(tag, { ...binding, mode: 'details' })).toBe(false)
    expect(bindsTo({ ...tag, src: 'other' }, binding)).toBe(true)
  })

  it('tells no tag from a tag this MyCal cannot use', () => {
    const fields = storedTag(tagOf(binding, 'none'))
    const read = (changed: Record<string, string | undefined>): string =>
      readTag(
        Object.fromEntries(
          Object.entries({ ...fields, ...changed }).filter(([, value]) => value !== undefined),
        ) as Record<string, string>,
      ).kind
    expect(readTag().kind).toBe('none')
    expect(readTag(fromGoogle({ other: 'kept' })).kind).toBe('none')
    expect(read({})).toBe('tag')
    expect(read({ uidh: 'legacy-unverified' })).toBe('other')
    expect(read({ v: '2' })).toBe('other')
    expect(read({ kind: 'mirror:r1' })).toBe('other')
    expect(read({ cal: 'google:a@example.com/primary' })).toBe('other')
    expect(read({ id: '' })).toBe('other')
    expect(read({ id: 'a\r\nX-INJECTED:1' })).toBe('other')
    expect(read({ mode: 'all' })).toBe('other')
    expect(read({ src: undefined })).toBe('other')
  })
})
