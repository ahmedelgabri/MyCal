import type { CalendarOptions } from '@fullcalendar/react'
import type { Scroller, ScrollerSyncerInterface } from '@fullcalendar/react/protected-api'
import { Effect, Exit, Scope } from 'effect'

import { listen } from './dom-effects'

type ScrollerInterface = Parameters<ScrollerSyncerInterface['handleChildren']>[0][number]
type Plugin = NonNullable<CalendarOptions['plugins']>[number]
type StartHandler = (isDevice: boolean) => void
type ScrollHandler = (isDevice: boolean, scroll: number) => void

/** How long after a wheel event a scroll still counts as the user's own, as FullCalendar's scrollers do. */
const WHEEL_MS = 500

let mouseIsDown = false
let lastWheel = -Infinity
const clearMouse = Effect.sync(() => {
  mouseIsDown = false
})
// For the whole page: FullCalendar never destroys its syncers, so they cannot own these listeners.
// HTML5 drags (sidebar reorder, .ics drop) and window blur suppress `mouseup`, so clear on those too.
Effect.runSync(
  Effect.all(
    [
      listen(
        document,
        'wheel',
        () =>
          Effect.sync(() => {
            lastWheel = performance.now()
          }),
        { capture: true, passive: true },
      ),
      listen(
        document,
        'mousedown',
        () =>
          Effect.sync(() => {
            mouseIsDown = true
          }),
        { capture: true },
      ),
      listen(document, 'mouseup', () => clearMouse, { capture: true }),
      listen(document, 'dragstart', () => clearMouse, { capture: true }),
      listen(document, 'dragend', () => clearMouse, { capture: true }),
      listen(document, 'pointercancel', () => clearMouse, { capture: true }),
      listen(window, 'blur', () => clearMouse),
    ],
    { discard: true },
  ).pipe(Scope.provide(Scope.makeUnsafe())),
)

/**
 * True while a scroll comes from the user: the trackpad or wheel, or a drag that scrolls at the edges.
 * Other scroll events come from layout, such as a position clamped when the content gets narrower.
 */
export const isUserScroll = (): boolean => mouseIsDown || performance.now() - lastWheel < WHEEL_MS

/** The group that moves each element sideways. */
const sideways = new WeakMap<HTMLElement, ScrollSync>()

/**
 * Keeps a group of FullCalendar scrollers at the same position on one axis. The pannable time grid needs
 * two: one moves the day header and the all-day row sideways with the grid, the other moves the hour
 * labels up and down with it.
 *
 * FullCalendar's free package has the pannable layout but leaves this class to its paid scrollgrid
 * plugin. This is MyCal's own, written against the internal `ScrollerSyncerInterface`, so a FullCalendar
 * update can break it; docs/DECISIONS.md has the reasons.
 */
class ScrollSync implements ScrollerSyncerInterface {
  private els: HTMLElement[] = []
  /** Where the listeners on the group's elements live, until the group changes. */
  private listening = Scope.makeUnsafe()
  /** Positions this class set itself. The scroll event each one causes must not be copied back. */
  private readonly echoes = new WeakMap<HTMLElement, number>()
  /** Last observed position on this axis per element, so cross-axis scrolls exit before DOM work. */
  private readonly lastPositions = new WeakMap<HTMLElement, number>()
  /**
   * The element the user scrolls, until it comes to rest. The others end a scroll at each position copied
   * to them; only the lead's end is the end of the user's scroll.
   */
  public lead: HTMLElement | undefined
  private scrolling = false
  private readonly startHandlers = new Set<StartHandler>()
  private readonly endHandlers = new Set<StartHandler>()
  private readonly scrollHandlers = new Set<ScrollHandler>()

  public constructor(private readonly horizontal = false) {}

  /** Marks the group's elements, so MyCal's code and styles can find them: the grid itself has both. */
  private get mark(): string {
    return this.horizontal ? 'panX' : 'panY'
  }

  private read(el: HTMLElement): number {
    return this.horizontal ? el.scrollLeft : el.scrollTop
  }

  /** Writes `position` to all `targets` first, then reads back clamped values to avoid layout thrashing. */
  private writeAll(targets: readonly HTMLElement[], position: number): void {
    const updated: HTMLElement[] = []
    for (const el of targets) {
      if (this.read(el) === position) continue
      if (this.horizontal) el.scrollLeft = position
      else el.scrollTop = position
      updated.push(el)
    }
    // Read back in a second pass: the browser may round or clamp what was asked for.
    for (const el of updated) {
      const clamped = this.read(el)
      this.echoes.set(el, clamped)
      this.lastPositions.set(el, clamped)
    }
  }

  private readonly onScrollEnd = (e: Event): Effect.Effect<void> =>
    Effect.sync(() => {
      // Each position copied to another element ends a scroll there; the lead's own end is the pan's.
      if (this.lead && e.currentTarget !== this.lead) return
      this.scrolling = false
      this.lead = undefined
    })

  private readonly onScroll = (e: Event): Effect.Effect<void> =>
    Effect.sync(() => {
      const source = e.currentTarget as HTMLElement
      const position = this.read(source)
      if (this.echoes.get(source) === position) {
        this.echoes.delete(source)
        return
      }
      if (this.lastPositions.get(source) === position) return
      this.lastPositions.set(source, position)
      this.writeAll(
        this.els.filter((el) => el !== source),
        position,
      )

      const isDevice = isUserScroll()
      if (isDevice) this.lead = source
      if (!this.scrolling) {
        this.scrolling = true
        for (const handler of this.startHandlers) handler(isDevice)
      }
      for (const handler of this.scrollHandlers) handler(isDevice, position)
      // The time grid remembers where the user scrolled only when told a scroll ended, and returns to that
      // place on every redraw. MyCal redraws in the middle of a pan, so it is told on every step.
      if (isDevice) for (const handler of this.endHandlers) handler(true)
    })

  public handleChildren(scrollers: (ScrollerInterface | null)[]): void {
    const els = scrollers.filter((s) => s !== null).map((s) => (s as Scroller).listener.el)
    if (els.length === this.els.length && els.every((el, i) => el === this.els[i])) return
    const position = this.els[0] ? this.read(this.els[0]) : undefined
    this.unbind()
    this.els = els
    const bind = (el: HTMLElement): Effect.Effect<void, never, Scope.Scope> =>
      Effect.sync(() => {
        el.dataset[this.mark] = ''
        this.lastPositions.set(el, this.read(el))
        if (this.horizontal) sideways.set(el, this)
      }).pipe(
        Effect.andThen(listen(el, 'scroll', this.onScroll, { passive: true })),
        Effect.andThen(listen(el, 'scrollend', this.onScrollEnd)),
      )
    Effect.runSync(Effect.forEach(els, bind, { discard: true }).pipe(Scope.provide(this.listening)))
    if (position !== undefined) this.writeAll(els, position)
  }

  private unbind(): void {
    this.lead = undefined
    Effect.runSync(Scope.close(this.listening, Exit.void))
    this.listening = Scope.makeUnsafe()
    this.els = []
  }

  public destroy(): void {
    this.unbind()
  }

  public get x(): number {
    return this.els[0]?.scrollLeft ?? 0
  }

  public get y(): number {
    return this.els[0]?.scrollTop ?? 0
  }

  public scrollTo({ x, y }: { x?: number; y?: number }): void {
    const position = this.horizontal ? x : y
    if (position === undefined) return
    this.writeAll(this.els, position)
  }

  public addScrollStartListener(handler: StartHandler): void {
    this.startHandlers.add(handler)
  }

  public removeScrollStartListener(handler: StartHandler): void {
    this.startHandlers.delete(handler)
  }

  public addScrollEndListener(handler: StartHandler): void {
    this.endHandlers.add(handler)
  }

  public removeScrollEndListener(handler: StartHandler): void {
    this.endHandlers.delete(handler)
  }

  public addScrollListener(handler: ScrollHandler): void {
    this.scrollHandlers.add(handler)
  }

  public removeScrollListener(handler: ScrollHandler): void {
    this.scrollHandlers.delete(handler)
  }
}

/** The grid that pans both ways, inside a calendar element. Absent in the month view. */
export const panGrid = (calendarEl: HTMLElement): HTMLElement | null =>
  calendarEl.querySelector<HTMLElement>('[data-pan-x][data-pan-y]')

/**
 * Puts the grid and the parts that pan sideways with it at one position in the same frame. Set on the
 * grid alone, the day header and the all-day row would follow a frame later and show the days before.
 */
export const panTo = (grid: HTMLElement, left: number): void => {
  sideways.get(grid)?.scrollTo({ x: left })
}

/** The element the user pans sideways, until the pan comes to rest. */
export const panLead = (calendarEl: HTMLElement): HTMLElement | undefined => {
  const grid = panGrid(calendarEl)
  return grid ? sideways.get(grid)?.lead : undefined
}

export const scrollSyncPlugin: Plugin = { name: 'mycal-scroll-sync', scrollerSyncerClass: ScrollSync }
