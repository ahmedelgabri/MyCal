import { Effect, FiberHandle, type Scope } from 'effect'
import { useState, type RefObject } from 'react'

import { observeChanges, oncePerFrame, useScoped } from './dom-effects'
import { panLead } from './scroll-sync'

/** An inline length in pixels, such as `23px`, as a number. */
const pixels = (value: string | undefined): number => Number((value ?? '').replace('px', '')) || 0

/**
 * Keeps the all-day row as tall as the days in view need, with one empty line to click in.
 *
 * FullCalendar sizes the row for the fullest of all the days it draws, and MyCal has it draw weeks to
 * both sides of the view for panning. One full day far outside the view would make the row tall for
 * every week near it.
 *
 * The row keeps its height while the user pans: a row that changed would move the hours under the
 * pointer. It opens or closes once the pan comes to rest, as motion.css animates it.
 */
export function useAllDayFit(calendarEl: RefObject<HTMLElement | null>): {
  /** Fits the row to the days in view, at the next frame. */
  changed: Effect.Effect<void>
} {
  const [fit] = useState(() => createFit(() => calendarEl.current))
  useScoped(() => fit.fitting, [fit])
  return fit
}

function createFit(calendarEl: () => HTMLElement | null): {
  changed: Effect.Effect<void>
  fitting: Effect.Effect<never, never, Scope.Scope>
} {
  const frame = oncePerFrame()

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
            observeChanges(lane, { subtree: true, attributes: true, attributeFilter: ['style'] }, frame.ask).pipe(
              Effect.andThen(frame.ask),
              Effect.andThen(Effect.never),
            ),
          )
        : Effect.void
      return FiberHandle.run(watching, heights)
    }

    return yield* frame.run(
      Effect.gen(function* () {
        const root = calendarEl()
        const lane = root?.querySelector<HTMLElement>('[data-pan-x] .nt-day-row') ?? undefined
        yield* watch(lane)
        // The end of the pan asks again.
        if (root && !panLead(root)) fitRow(lane)
      }),
    )
  })

  return { changed: frame.ask, fitting }
}

function fitRow(lane: HTMLElement | undefined): void {
  const scroller = lane?.closest<HTMLElement>('[data-pan-x]')
  if (!lane || !scroller) return
  const days = [...lane.querySelectorAll('[role="cell"]')]
  const needs = days.map((day) => pixels(day.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight))
  // FullCalendar gives a day no height at first, and 0 until it has measured the day's events: again
  // each time it draws the weeks again.
  const unmeasured = days.map(
    (day, i) =>
      !day.querySelector('[style*="min-height"]') || (needs[i] === 0 && day.querySelector('[role="listitem"]')),
  )
  const dayWidth = scroller.scrollWidth / needs.length
  const first = Math.floor(scroller.scrollLeft / dayWidth)
  const last = Math.floor((scroller.scrollLeft + scroller.clientWidth - 1) / dayWidth)
  // Its height comes a step later and asks for another fit. Fitted before, the row would close and open again.
  if (unmeasured.slice(first, last + 1).some(Boolean)) return
  // What FullCalendar puts around a day's events, and at least one line of an event. The row has a fixed
  // height, so it stays as it is while FullCalendar measures; the days' events stretch to it, the rest not.
  const events = lane.querySelector<HTMLElement>('[role="cell"] [style*="min-height"]')?.parentElement
  const around = (events?.closest<HTMLElement>('[role="cell"]')?.offsetHeight ?? 0) - (events?.offsetHeight ?? 0)
  const spare = Math.max(around, lane.querySelector<HTMLElement>('[role="listitem"]')?.offsetHeight ?? 0)
  // The corner with the chevron sets the row's least height; a shorter lane would end the day lines early.
  const corner = lane.closest('[role="row"]')?.querySelector<HTMLElement>('.nt-all-day-header > *')
  const height = Math.max(Math.max(0, ...needs.slice(first, last + 1)) + spare, corner?.offsetHeight ?? 0)
  const now = pixels(lane.style.height)
  if (height === now) return
  lane.style.height = `${height}px`
}
