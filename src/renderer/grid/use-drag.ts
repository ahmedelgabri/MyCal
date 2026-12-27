import { Clock, Deferred, Effect, type Scope } from 'effect'
import { useState } from 'react'

import { listen, nextFrame, useLatestRun } from '../dom-effects'
import { SLOT_MINUTES } from './day-layout'
import { DAY_MINUTES, timeAt } from './days'
import { isSameTime, timed, wholeDays, type Draft, type DrawnEvent, type When } from './drawn'
import type { GridHandle, Hit } from './grid'

/** How far, in pixels, a press must move before it is a drag. */
const DRAG_START_PX = 5
/** A drag this near to an edge scrolls, faster the nearer it is, up to so many pixels a second. */
const SCROLL_EDGE = { distance: 50, speed: 300 }

type Grip = Draft['kind']

interface Deps {
  grid: () => GridHandle | null
  /** Draws what the pointer has now, or nothing. */
  draw: (draft: Draft | null) => void
  /** The user tried to drag an event that guests may change. */
  onGuestDrag: () => void
  /** The pointer let go of an event, or of a new one, at another place. */
  onDrop: (draft: Draft) => void
}

/** What a press is on. `day` is set for an event in a list, which is not at its place in the grid. */
interface Press {
  x: number
  y: number
  item: DrawnEvent | null
  resizes: boolean
  day?: number
}

const shifted = (date: Date, minutes: number): Date => {
  const moved = new Date(date)
  moved.setMinutes(moved.getMinutes() + minutes)
  return moved
}

const minutesBetween = (from: Hit, to: Hit): number =>
  (to.day - from.day) * DAY_MINUTES + (to.minutes ?? 0) - (from.minutes ?? 0)

/** Where an event goes that was taken at `from` and is now at `to`. */
export function movedWhen(item: DrawnEvent, from: Hit, to: Hit): When {
  const days = to.day - from.day
  // A timed event drawn over whole days has no place among the hours: there it moves by days only.
  if (item.spansDays || (item.allDay && to.minutes === null)) return wholeDays(item.firstDay + days, item.endDay + days)
  if (item.allDay) return timed(timeAt(to.day, to.minutes ?? 0), timeAt(to.day, (to.minutes ?? 0) + 60))
  if (from.minutes !== null && to.minutes === null) return wholeDays(to.day, to.day + 1)
  const minutes = minutesBetween(from, to)
  return timed(shifted(item.start, minutes), shifted(item.end, minutes))
}

/** How long an event gets whose end was taken at `from` and is now at `to`; nothing when it would end before it starts. */
export function resizedWhen(item: DrawnEvent, from: Hit, to: Hit): When | null {
  if (item.allDay) return wholeDays(item.firstDay, Math.max(item.endDay + to.day - from.day, item.firstDay + 1))
  if (to.minutes === null) return null
  const end = shifted(item.end, minutesBetween(from, to))
  return end > item.start ? timed(item.start, end) : null
}

/** The time so many minutes after the grids' first day began, by the clock. */
const atMinute = (minutes: number): Date => timeAt(Math.floor(minutes / DAY_MINUTES), minutes % DAY_MINUTES)

/** The time a drag across empty time covers, whichever way it went. */
export function selectedWhen(from: Hit, to: Hit): When {
  if (from.minutes === null) return wholeDays(Math.min(from.day, to.day), Math.max(from.day, to.day) + 1)
  const one = from.day * DAY_MINUTES + from.minutes
  const other = to.day * DAY_MINUTES + (to.minutes ?? 0)
  return timed(atMinute(Math.min(one, other)), atMinute(Math.max(one, other) + SLOT_MINUTES))
}

/** How fast to scroll on one axis, in pixels a second, for a pointer at `at` between two edges. */
function speedAt(at: number, low: number, high: number, moved: { low: boolean; high: boolean }): number {
  const { distance, speed } = SCROLL_EDGE
  const strength = (from: number): number => (Math.min(Math.max(distance - from, 0), distance) / distance) ** 2 * speed
  // Only toward where the pointer has gone: a drag that starts at an edge does not run off with the grid.
  return (moved.high ? strength(high - at) : 0) - (moved.low ? strength(at - low) : 0)
}

interface Dragging {
  /** Follows a press until the pointer is up. */
  start: (press: Press) => void
  /** The pointer went down anywhere: what it does next is not the end of an earlier drag. */
  forget: () => void
  /** Whether the click that comes now is the end of a drag, and is not meant as a click. */
  isEnding: () => boolean
}

/** Moving and resizing events, and dragging across empty time for a new one. */
export function useDrag(deps: Deps): Dragging {
  const run = useLatestRun()
  const [dragging] = useState(() => createDragging(deps, run))
  return dragging
}

function createDragging(
  { grid, draw, onGuestDrag, onDrop }: Deps,
  run: (effect: Effect.Effect<void>) => void,
): Dragging {
  let dragged = false

  const drag = ({ x, y, item, resizes, day }: Press, taken: Hit): Effect.Effect<void, never, Scope.Scope> =>
    Effect.gen(function* () {
      const from = day === undefined ? taken : { ...taken, day }
      const kind: Grip = item === null ? 'new' : resizes ? 'resizing' : 'lifted'
      const released = yield* Deferred.make<boolean>()
      const began = yield* Deferred.make<boolean>()
      const pointer = { x, y }
      const moved = { left: false, right: false, up: false, down: false }
      let draft: Draft | null = null

      const whenAt = (to: Hit): When | null => {
        if (!item) return selectedWhen(from, to)
        return resizes ? resizedWhen(item, from, to) : movedWhen(item, from, to)
      }
      const update = Effect.sync(() => {
        const to = grid()?.hit(pointer.x, pointer.y)
        const when = to && whenAt(to)
        if (!when || (draft && isSameTime(draft.when, when))) return
        draft = { kind, item, when }
        draw(draft)
      })
      const follow = (move: PointerEvent): Effect.Effect<void> =>
        Effect.gen(function* () {
          moved.left ||= move.clientX < pointer.x
          moved.right ||= move.clientX > pointer.x
          moved.up ||= move.clientY < pointer.y
          moved.down ||= move.clientY > pointer.y
          pointer.x = move.clientX
          pointer.y = move.clientY
          if (!Deferred.isDoneUnsafe(began)) {
            if (Math.hypot(pointer.x - x, pointer.y - y) < DRAG_START_PX) return
            // Here, since the click comes with the release and before what follows it.
            dragged = true
            yield* Deferred.succeed(began, true)
          }
          yield* update
        })
      const end = (dropped: boolean) => (): Effect.Effect<void> => Effect.asVoid(Deferred.succeed(released, dropped))

      yield* listen(document, 'pointermove', follow)
      yield* listen(document, 'pointerup', end(true))
      yield* listen(document, 'pointercancel', end(false))
      yield* listen(window, 'blur', end(false))
      yield* listen(
        document,
        'keydown',
        (e) =>
          Effect.suspend(() => {
            if (e.key !== 'Escape' || !Deferred.isDoneUnsafe(began)) return Effect.void
            e.preventDefault()
            e.stopPropagation()
            return end(false)()
          }),
        { capture: true },
      )
      yield* Effect.forkScoped(Deferred.await(began).pipe(Effect.andThen(scrollAtEdges(pointer, moved, update))))

      const dropped = yield* Deferred.await(released)
      if (!Deferred.isDoneUnsafe(began)) return
      draw(null)
      if (dropped && draft !== null) onDrop(draft)
    })

  const scrollAtEdges = (
    pointer: { x: number; y: number },
    moved: { left: boolean; right: boolean; up: boolean; down: boolean },
    update: Effect.Effect<void>,
  ): Effect.Effect<never> =>
    Effect.gen(function* () {
      let last = yield* Clock.currentTimeMillis
      const rest = { x: 0, y: 0 }
      const step = Effect.flatMap(Clock.currentTimeMillis, (now) => {
        const seconds = (now - last) / 1000
        last = now
        const at = grid()?.scroller()
        if (!at) return Effect.void
        const { el, area } = at
        rest.x += speedAt(pointer.x, area.left, area.right, { low: moved.left, high: moved.right }) * seconds
        // Over the all-day row the pointer is past the hours, and they stay.
        if (pointer.y >= area.top) {
          rest.y += speedAt(pointer.y, area.top, area.bottom, { low: moved.up, high: moved.down }) * seconds
        }
        const x = Math.trunc(rest.x)
        const y = Math.trunc(rest.y)
        if (x === 0 && y === 0) return Effect.void
        rest.x -= x
        rest.y -= y
        el.scrollBy(x, y)
        return update
      })
      return yield* Effect.forever(Effect.andThen(nextFrame, step))
    })

  /** An event guests may change but MyCal may not: says so once the pointer moves as for a drag. */
  const refuse = ({ x, y }: Press): Effect.Effect<void, never, Scope.Scope> =>
    Effect.gen(function* () {
      const pulled = yield* Deferred.make<boolean>()
      const cancel = (): Effect.Effect<void> => Effect.asVoid(Deferred.succeed(pulled, false))
      yield* listen(document, 'pointermove', (move) =>
        Math.hypot(move.clientX - x, move.clientY - y) < DRAG_START_PX
          ? Effect.void
          : Effect.asVoid(Deferred.succeed(pulled, true)),
      )
      yield* listen(document, 'pointerup', cancel)
      yield* listen(document, 'pointercancel', cancel)
      yield* listen(window, 'blur', cancel)
      if (yield* Deferred.await(pulled)) onGuestDrag()
    })

  return {
    start: (press) => {
      const { item, x, y } = press
      if (item && !item.event.editable) {
        if (item.event.guestsCanModify === true) run(Effect.scoped(refuse(press)))
        return
      }
      const from = grid()?.hit(x, y)
      if (from) run(Effect.scoped(drag(press, from)))
    },
    forget: () => {
      dragged = false
    },
    isEnding: () => dragged,
  }
}
