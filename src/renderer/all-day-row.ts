import { Effect, FiberHandle, Ref, type Scope } from 'effect'
import { useState, type RefObject } from 'react'

import { observeChanges, oncePerFrame, useScoped } from './dom-effects'

/** An inline length in pixels, such as `23px`, as a number. */
const pixels = (value: string | undefined): number => Number((value ?? '').replace('px', '')) || 0

/**
 * Keeps the all-day row as tall as the days in view need, with one empty line to click in.
 *
 * FullCalendar sizes the row for the fullest of all the days it draws, and MyCal has it draw weeks to
 * both sides of the view for panning. One full day far outside the view would make the row tall for
 * every week near it.
 *
 * `changed(false)` is for the middle of a pan, where the row only grows: a row that shrank would move
 * the hours under the pointer.
 */
export function useAllDayFit(calendarEl: RefObject<HTMLElement | null>): {
  changed: (exact: boolean) => Effect.Effect<void>
} {
  const [fit] = useState(() => createFit(() => calendarEl.current))
  useScoped(() => fit.fitting, [fit])
  return fit
}

function createFit(calendarEl: () => HTMLElement | null): {
  changed: (exact: boolean) => Effect.Effect<void>
  fitting: Effect.Effect<never, never, Scope.Scope>
} {
  const frame = oncePerFrame()
  // One exact ask makes the next fit exact.
  const exactNext = Ref.makeUnsafe(false)
  const ask = (exact: boolean): Effect.Effect<void> =>
    Ref.update(exactNext, (before) => before || exact).pipe(Effect.andThen(frame.ask))

  const fitting = Effect.gen(function* () {
    const watching = yield* FiberHandle.make()
    let watched: HTMLElement | undefined
    // FullCalendar gives each day the height its events need one step after they appear, as an inline
    // style, and nothing tells when. So the days are watched for that.
    const watch = (lane: HTMLElement | undefined): Effect.Effect<unknown> => {
      if (lane === watched) return Effect.void
      watched = lane
      // The watch starts in a fiber of its own, so one task after the fit that found the row. A height
      // that came in between was seen by neither: one more fit, asked for once the watch is on, reads it.
      const heights = lane
        ? Effect.scoped(
            observeChanges(lane, { subtree: true, attributes: true, attributeFilter: ['style'] }, ask(true)).pipe(
              Effect.andThen(ask(true)),
              Effect.andThen(Effect.never),
            ),
          )
        : Effect.void
      return FiberHandle.run(watching, heights)
    }

    return yield* frame.run(
      Effect.gen(function* () {
        const exact = yield* Ref.getAndSet(exactNext, false)
        const lane = calendarEl()?.querySelector<HTMLElement>('[data-pan-x] .nt-day-row') ?? undefined
        yield* watch(lane)
        fitRow(lane, exact)
      }),
    )
  })

  return { changed: ask, fitting }
}

function fitRow(lane: HTMLElement | undefined, exact: boolean): void {
  const scroller = lane?.closest<HTMLElement>('[data-pan-x]')
  if (!lane || !scroller) return
  const needs = [...lane.querySelectorAll('[role="cell"]')].map((day) =>
    pixels(day.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight),
  )
  const dayWidth = scroller.scrollWidth / needs.length
  const first = Math.floor(scroller.scrollLeft / dayWidth)
  const last = Math.floor((scroller.scrollLeft + scroller.clientWidth - 1) / dayWidth)
  // What FullCalendar puts around the events of the fullest day, and at least one line of an event.
  const spare = Math.max(
    lane.scrollHeight - Math.max(...needs),
    lane.querySelector<HTMLElement>('[role="listitem"]')?.offsetHeight ?? 0,
  )
  // The corner with the chevron sets the row's least height; a shorter lane would end the day lines early.
  const corner = lane.closest('[role="row"]')?.querySelector<HTMLElement>('.nt-all-day-header > *')
  const height = Math.max(Math.max(0, ...needs.slice(first, last + 1)) + spare, corner?.offsetHeight ?? 0)
  const now = pixels(lane.style.maxHeight)
  if (height === now || (!exact && height < now)) return
  lane.style.maxHeight = `${height}px`
}
