import { createStore, useSelector } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { CalendarEvent } from '../shared/types'
import { EventDetails } from './kit/EventDetails'
import type { DetailsOptions } from './kit/EventDetails'
import { LeavingContext } from './kit/Leaving'

export type { PopoverAction, SourceLabel } from './kit/EventDetails'

export interface EventPopover {
  /** Draws the popover while an event is open. The app has one of these. */
  Popover: () => JSX.Element | null
  open: (event: CalendarEvent, anchor: DOMRect) => void
  close: () => void
  /** The event whose popover is open, if any. */
  readonly current: CalendarEvent | undefined
}

interface Shown {
  event: CalendarEvent
  anchor: DOMRect
  /** Closed, and still on the page while it animates out. */
  leaving: boolean
}

export function createEventPopover(options: DetailsOptions): EventPopover {
  const shown = createStore<Shown | null>(null)
  const close = (): void => {
    shown.setState((now) => now && { ...now, leaving: true })
  }
  /** Takes the popover off the page, unless another event was opened while this one left. */
  const gone = (left: Shown): void => {
    shown.setState((now) => (now === null || now.event !== left.event || !now.leaving ? now : null))
  }

  function Popover(): JSX.Element | null {
    const state = useSelector(shown)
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
          // A new popover for each event, so it is placed again.
          key={`${state.event.sourceId}|${state.event.id}`}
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
    open(event, anchor) {
      shown.setState(() => ({ event, anchor, leaving: false }))
    },
    close,
    get current(): CalendarEvent | undefined {
      const now = shown.get()
      return now === null || now.leaving ? undefined : now.event
    },
  }
}
