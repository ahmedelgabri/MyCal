import { useEffect, useState, type RefObject } from 'react'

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
export function useAllDayFit(calendarEl: RefObject<HTMLElement | null>): { changed: (exact: boolean) => void } {
  const [fit] = useState(() => createFit(() => calendarEl.current))
  useEffect(() => fit.stop, [fit])
  return fit
}

function createFit(calendarEl: () => HTMLElement | null): { changed: (exact: boolean) => void; stop: () => void } {
  let frame: number | undefined
  let exactNext = false
  let watched: HTMLElement | undefined
  // FullCalendar gives each day the height its events need one step after they appear, as an inline
  // style, and nothing tells when. So the days are watched for that.
  const heights = new MutationObserver(() => {
    changed(true)
  })

  function watch(lane: HTMLElement | undefined): void {
    if (lane === watched) return
    heights.disconnect()
    if (lane) heights.observe(lane, { subtree: true, attributes: true, attributeFilter: ['style'] })
    watched = lane
  }

  function fit(exact: boolean): void {
    const lane = calendarEl()?.querySelector<HTMLElement>('[data-pan-x] .nt-day-row') ?? undefined
    const scroller = lane?.closest<HTMLElement>('[data-pan-x]')
    watch(lane)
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

  function changed(exact: boolean): void {
    exactNext ||= exact
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      fit(exactNext)
      exactNext = false
    })
  }

  return {
    changed,
    stop() {
      heights.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
    },
  }
}
