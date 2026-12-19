import { Effect, FiberHandle, type Scope } from 'effect'
import { useState, type RefObject } from 'react'

import { observeChanges, oncePerFrame, reported, useLatestRun, useScoped } from './dom-effects'
import { panLead } from './scroll-sync'

/** An inline length in pixels, such as `23px`, as a number. */
const pixels = (value: string | undefined): number => Number((value ?? '').replace('px', '')) || 0

export interface AllDayFit {
  changed: Effect.Effect<void>
  panning: Effect.Effect<void>
}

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
export function useAllDayFit(calendarEl: RefObject<HTMLElement | null>): AllDayFit {
  const settle = useLatestRun()
  const [fit] = useState(() => createFit(() => calendarEl.current, settle))
  useScoped(() => reported(fit.fitting), [fit])
  return fit
}

function createFit(
  calendarEl: () => HTMLElement | null,
  settle: (effect: Effect.Effect<void>) => void,
): AllDayFit & { fitting: Effect.Effect<never, never, Scope.Scope> } {
  const frame = oncePerFrame()
  // Chromium can send scrollend between consecutive wheel events, including during momentum.
  let moving = false
  const rest = reported(
    Effect.gen(function* () {
      yield* Effect.sleep('100 millis')
      moving = false
      yield* frame.ask
    }),
  )
  const panning = Effect.sync(() => {
    moving = true
    settle(rest)
  })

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
      return FiberHandle.run(watching, reported(heights))
    }

    return yield* frame.run(
      Effect.gen(function* () {
        const root = calendarEl()
        const lane = root?.querySelector<HTMLElement>('[data-pan-x] .nt-day-row') ?? undefined
        yield* watch(lane)
        // The end of the pan asks again.
        if (root && !moving && !panLead(root)) fitRow(lane)
      }),
    )
  })

  return { changed: frame.ask, panning, fitting }
}

function fitRow(lane: HTMLElement | undefined): void {
  const scroller = lane?.closest<HTMLElement>('[data-pan-x]')
  if (!lane || !scroller) return
  const days = [...lane.querySelectorAll('[role="cell"]')]
  const dayWidth = scroller.scrollWidth / days.length
  const first = Math.floor(scroller.scrollLeft / dayWidth)
  const last = Math.floor((scroller.scrollLeft + scroller.clientWidth - 1) / dayWidth)
  const shown = days.slice(first, last + 1).map((day) => ({
    day,
    events: day.querySelector<HTMLElement>('[style*="min-height"]'),
  }))
  const needs = shown.map(({ events }) => pixels(events?.style.minHeight))
  // FullCalendar gives a day no height at first, and 0 until it has measured the day's events: again
  // each time it draws the weeks again. That height comes a step later and asks for another fit; fitted
  // before, the row would close and open again.
  if (
    shown.some(({ day, events }, i) => !events || (needs[i] === 0 && day.querySelector('[role="listitem"]') !== null))
  ) {
    return
  }
  // What FullCalendar puts around a day's events, and at least one line of an event. The row has a fixed
  // height, so it stays as it is while FullCalendar measures; the days' events stretch to it, the rest not.
  const list = shown[0]?.events?.parentElement
  const around = (list?.closest<HTMLElement>('[role="cell"]')?.offsetHeight ?? 0) - (list?.offsetHeight ?? 0)
  const spare = Math.max(around, lane.querySelector<HTMLElement>('[role="listitem"]')?.offsetHeight ?? 0)
  // The corner with the chevron sets the row's least height; a shorter lane would end the day lines early.
  const corner = lane.closest('[role="row"]')?.querySelector<HTMLElement>('.nt-all-day-header > *')
  const height = Math.max(Math.max(0, ...needs) + spare, corner?.offsetHeight ?? 0)
  if (height === pixels(lane.style.getPropertyValue('--mc-all-day-height'))) return
  lane.style.setProperty('--mc-all-day-height', `${height}px`)
}
