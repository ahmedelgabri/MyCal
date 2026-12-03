import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from '@effect/vitest'
import { Effect } from 'effect'

import type { CalendarEvent } from '../../shared/types'
import { openEventStore } from '../store/event-store'
import { hashOf, storedTag, tagOf, type Binding } from './tag'

const binding: Binding = {
  sourceId: 'google:a@example.com/primary',
  id: 'lunch',
  uidh: hashOf('uid', 'lunch@example.com'),
  slot: '',
  series: '',
  mode: 'busy',
}
const block: CalendarEvent = {
  id: 'block-1',
  sourceId: 'icloud:p1/work',
  title: 'Busy',
  start: '2026-12-01T12:00:00.000Z',
  end: '2026-12-01T13:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  tag: storedTag(tagOf(binding, '"7"')),
}

describe('the block tables', () => {
  it.effect('keep what the engine saves, find tagged events, and go with the account they are on', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* Effect.promise(async () => mkdtemp(path.join(tmpdir(), 'mycal-blocks-')))
        const store = yield* openEventStore(path.join(dir, 'events.db'), { add: vi.fn<(line: string) => void>() })
        const key = { sourceId: block.sourceId, id: block.id }
        yield* store.write(
          block.sourceId,
          { start: new Date('2026-12-01'), end: new Date('2026-12-02') },
          [block, { ...block, id: 'plain', tag: undefined }],
          1,
        )
        yield* store.blocks.seen.put(key, { tag: tagOf(binding, '"7"'), status: 'managed', due: 5, failures: 0 })

        expect(yield* store.blocks.tagged()).toEqual([{ key, tag: block.tag }])

        yield* store.forget('icloud:p1')
        expect(yield* store.blocks.seen.all()).toEqual([])
        expect(yield* store.blocks.seen.get(key)).toBeNull()
      }),
    ),
  )
})
