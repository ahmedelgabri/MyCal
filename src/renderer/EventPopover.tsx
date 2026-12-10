import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { lazy, Suspense, type JSX } from 'react'

import type { CalendarEvent } from '../shared/types'
import { promised } from './dom-effects'
import type { DetailsOptions } from './kit/EventDetails'
import { LeavingContext } from './kit/Leaving'
import { keptAtom, registry } from './registry'

export type { PopoverAction } from './kit/EventDetails'

let detailsLoaded = false
const EventDetails = lazy(async () =>
  promised(
    Effect.tryPromise(async () => import('./kit/EventDetails')).pipe(
      Effect.map((m) => {
        detailsLoaded = true
        return { default: m.EventDetails }
      }),
    ),
  ),
)

export interface EventPopover {
  /** Draws the popover while an event is open. The app has one of these. */
  Popover: () => JSX.Element | null
  open: (event: CalendarEvent, anchor: DOMRect) => void
  close: () => void
  /** The event whose popover is open, if any. */
  readonly current: CalendarEvent | undefined
  /** The same, for what draws it; null also while the popover leaves. */
  openEvent: Atom.Atom<CalendarEvent | null>
}

interface Shown {
  event: CalendarEvent
  anchor: DOMRect
  /** Closed, and still on the page while it animates out. */
  leaving: boolean
}

export function createEventPopover(options: DetailsOptions): EventPopover {
  const shown = keptAtom<Shown | null>(null)
  const close = (): void => {
    // If the lazy EventDetails chunk has not mounted yet, there is no leave animation to call `gone()`.
    registry.update(shown, (now) => (now && detailsLoaded ? { ...now, leaving: true } : null))
  }
  /** Takes the popover off the page, unless another event was opened while this one left. */
  const gone = (left: Shown): void => {
    registry.update(shown, (now) => (now === null || now.event !== left.event || !now.leaving ? now : null))
  }

  function Popover(): JSX.Element | null {
    const state = useAtomValue(shown)
    if (!state) return null
    return (
      <LeavingContext
        value={{
          leaving: state.leaving,
          gone: () => {
            gone(state)
          },
        }}
      >
        <Suspense>
          <EventDetails
            // A new popover for each occurrence, so it is placed again.
            key={`${state.event.sourceId}|${state.event.id}|${state.event.start}`}
            event={state.event}
            anchor={state.anchor}
            options={options}
            onClose={close}
          />
        </Suspense>
      </LeavingContext>
    )
  }

  return {
    Popover,
    openEvent: Atom.make((get) => {
      const now = get(shown)
      return now === null || now.leaving ? null : now.event
    }),
    open(event, anchor) {
      registry.set(shown, { event, anchor, leaving: false })
    },
    close,
    get current(): CalendarEvent | undefined {
      const now = registry.get(shown)
      return now === null || now.leaving ? undefined : now.event
    },
  }
}
