import { createStore, useSelector } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { CalendarEvent } from '../shared/types'
import { EventDetails } from './kit/EventDetails'
import type { DetailsOptions } from './kit/EventDetails'

export type { PopoverAction, SourceLabel } from './kit/EventDetails'

export interface EventPopover {
  /** Draws the popover while an event is open. The app has one of these. */
  Popover: () => JSX.Element | null
  open: (event: CalendarEvent, anchor: DOMRect) => void
  close: () => void
  /** The event whose popover is open, if any. */
  readonly current: CalendarEvent | undefined
}

export function createEventPopover(options: DetailsOptions): EventPopover {
  const shown = createStore<{ event: CalendarEvent; anchor: DOMRect } | null>(null)
  const close = (): void => {
    shown.setState(() => null)
  }

  function Popover(): JSX.Element | null {
    const state = useSelector(shown)
    if (!state) return null
    return (
      <EventDetails
        // A new popover for each event, so it is placed again.
        key={`${state.event.sourceId}|${state.event.id}`}
        event={state.event}
        anchor={state.anchor}
        options={options}
        onClose={close}
      />
    )
  }

  return {
    Popover,
    open(event, anchor) {
      shown.setState(() => ({ event, anchor }))
    },
    close,
    get current(): CalendarEvent | undefined {
      return shown.get()?.event
    },
  }
}
