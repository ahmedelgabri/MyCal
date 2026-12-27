import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect, type Scope } from 'effect'
import { TestClock } from 'effect/testing'

import type { CalendarEvent, MenuBarPrefs } from '../shared/types'
import type { Desktop } from './desktop'
import { makeMenuBarEvents, type MenuBarEvents } from './menu-bar-events'

const WORK = 'google:me@example.com/work'
const HOME = 'google:me@example.com/home'
const HOLIDAYS = 'google:me@example.com/holidays'

const NOW = Date.UTC(2026, 10, 18, 12)
const event = (id: string, sourceId: string, minutes: number): CalendarEvent => ({
  id,
  sourceId,
  title: id,
  start: new Date(NOW + minutes * 60_000).toISOString(),
  end: new Date(NOW + (minutes + 15) * 60_000).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
})
// The soonest is on the calendar the menu bar hides.
const EVENTS = [event('holiday', HOLIDAYS, 10), event('work', WORK, 20), event('home', HOME, 30)]

const nothing = (): void => {
  // The test reads the view; nothing shows or opens.
}
const desktop: Desktop = {
  notify: nothing,
  copy: () => Effect.void,
  open: () => Effect.void,
  runAsAdmin: () => Effect.void,
  showInMenuBar: nothing,
}

const menuBarSaved = (prefs: Partial<MenuBarPrefs>): Effect.Effect<MenuBarEvents, never, Scope.Scope> =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW)
    const dir = yield* Effect.promise(async () => mkdtemp(path.join(tmpdir(), 'mycal-menu-bar-')))
    const file = path.join(dir, 'menu-bar.json')
    yield* Effect.promise(async () => writeFile(file, JSON.stringify(prefs)))
    return yield* makeMenuBarEvents({
      file,
      desktop,
      heldEvents: () => Effect.succeed(EVENTS),
      openEvent: nothing,
    })
  })

const menuBarHiding = (hidden: string[]): Effect.Effect<MenuBarEvents, never, Scope.Scope> =>
  menuBarSaved({ hidden, allDay: false, use24Hour: true, days: 1 })

describe('menu bar view', () => {
  it.effect('keeps the choices saved before there was one for the days', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const menuBar = yield* menuBarSaved({ hidden: [HOLIDAYS], allDay: false, use24Hour: true })
        expect((yield* menuBar.view()).next?.id).toBe('work')
      }),
    ),
  )

  it.effect('shows the same meeting in the new local time zone', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const previous = process.env['TZ']
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (previous === undefined) delete process.env['TZ']
            else process.env['TZ'] = previous
          }),
        )
        const menuBar = yield* menuBarHiding([])
        for (const zone of ['Europe/Amsterdam', 'America/New_York']) {
          process.env['TZ'] = zone
          const view = yield* menuBar.view()
          const time = new Intl.DateTimeFormat(undefined, {
            hour: 'numeric',
            minute: '2-digit',
            hour12: false,
            timeZone: zone,
          }).format(NOW + 10 * 60_000)
          expect(view.days[0]?.items[0]?.label).toBe(`${time} holiday`)
          expect(view.next?.start).toBe(EVENTS[0]?.start)
        }
      }),
    ),
  )

  it.effect('keeps two minute digits across a whole hour and below ten minutes', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const menuBar = yield* menuBarHiding([])
        for (const [minutes, label] of [
          [121, '2 h 01 min'],
          [120, '2 h 00 min'],
          [119, '1 h 59 min'],
          [9, '09 min'],
        ] as const) {
          yield* TestClock.setTime(NOW + (10 - minutes) * 60_000)
          expect((yield* menuBar.view()).title).toBe(`holiday in ${label}`)
        }
      }),
    ),
  )

  it.effect('leaves out the calendars it hides, and those a request skips', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const menuBar = yield* menuBarHiding([HOLIDAYS])
        expect((yield* menuBar.view()).next?.id).toBe('work')
        expect((yield* menuBar.view({ skip: new Set([WORK]) })).next?.id).toBe('home')
      }),
    ),
  )

  it.effect('shows the calendars a request names, also one it hides', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const menuBar = yield* menuBarHiding([HOLIDAYS])
        expect((yield* menuBar.view({ only: new Set([HOLIDAYS, HOME]) })).next?.id).toBe('holiday')
        expect((yield* menuBar.view({ only: new Set([HOLIDAYS, HOME]), skip: new Set([HOLIDAYS]) })).next?.id).toBe(
          'home',
        )
      }),
    ),
  )
})
