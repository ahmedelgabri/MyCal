import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { createNotifier } from './notifier'

const at = (hour: number, minute = 0): number => Date.UTC(2026, 10, 18, hour, minute)
const standup: CalendarEvent = {
  id: 'standup',
  sourceId: 'acc/cal',
  title: 'Standup',
  start: new Date(at(10)).toISOString(),
  end: new Date(at(10, 30)).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  reminders: [10],
}

const NOTHING_HELD: CalendarEvent[] = []

/** A notifier over one stored event, with a clock the test moves and the account's answer for a re-read. */
function setup(
  reread: () => Promise<CalendarEvent | undefined>,
  muted = false,
): {
  clock: { now: number }
  shown: string[]
  tick: () => Promise<void>
} {
  const clock = { now: at(9, 49) }
  const shown: string[] = []
  const notifier = createNotifier({
    upcoming: async () => [standup],
    reread,
    enabled: () => !muted,
    show: (reminder) => {
      shown.push(`${reminder.event.title} ${reminder.event.start}`)
    },
    now: () => clock.now,
  })
  return { clock, shown, tick: notifier.tick }
}

describe('notifier', () => {
  it('alerts once, when the alert time passes', async () => {
    const { clock, shown, tick } = setup(async () => standup)
    await tick()
    expect(shown).toEqual([])
    clock.now = at(9, 50)
    await tick()
    clock.now = at(9, 51)
    await tick()
    expect(shown).toEqual([`Standup ${standup.start}`])
  })

  it('stays quiet for an event that was moved or deleted since it was stored', async () => {
    const moved = setup(async () => ({ ...standup, start: new Date(at(11)).toISOString() }))
    moved.clock.now = at(9, 50)
    await moved.tick()
    expect(moved.shown).toEqual([])

    const deleted = setup(async () => NOTHING_HELD.at(0))
    deleted.clock.now = at(9, 50)
    await deleted.tick()
    expect(deleted.shown).toEqual([])
  })

  it('alerts from what it holds when the account cannot be reached', async () => {
    const offline = setup(async () => {
      throw new TypeError('fetch failed')
    })
    offline.clock.now = at(9, 50)
    await offline.tick()
    expect(offline.shown).toHaveLength(1)
  })

  it('stays quiet for a calendar with alerts turned off', async () => {
    const muted = setup(async () => standup, true)
    muted.clock.now = at(9, 50)
    await muted.tick()
    expect(muted.shown).toEqual([])
  })
})
