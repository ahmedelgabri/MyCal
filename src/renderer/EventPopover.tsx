import { useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'
import type { JSX } from 'react'

import type { CalendarEvent } from '../shared/types'
import { EventDetails } from './kit/EventDetails'
import type { DetailsOptions } from './kit/EventDetails'
import { LeavingContext } from './kit/Leaving'
import { keptAtom, registry } from './registry'

export type { PopoverAction } from './kit/EventDetails'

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
    registry.update(shown, (now) => now && { ...now, leaving: true })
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
        <EventDetails
          // A new popover for each occurrence, so it is placed again.
          key={`${state.event.sourceId}|${state.event.id}|${state.event.start}`}
          event={state.event}
          anchor={state.anchor}
          options={options}
          onClose={close}
        />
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
