import { useAtomValue } from '@effect/atom-react'
import type { JSX } from 'react'

import { Popover } from '../kit/Popover'
import { dateOf } from './days'
import type { DrawnEvent } from './drawn'
import { DayEvent } from './EventCard'
import { minuteClock } from './HourAxis'

/** All the events of a day that has no room for them, beside its “N more”. */
export function MorePopover({
  day,
  anchor,
  items,
  use24Hour,
  onClose,
}: {
  day: number
  anchor: DOMRect
  items: readonly DrawnEvent[]
  use24Hour: boolean
  onClose: () => void
}): JSX.Element {
  const now = useAtomValue(minuteClock)
  const title = dateOf(day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <Popover anchor={anchor} side="right" label={title} onClose={onClose} className="gap-1.5">
      <div className="px-1 font-semibold">{title}</div>
      <div className="nt-more-list" data-more-day={day}>
        {items.map((item) => (
          <DayEvent
            key={item.key}
            item={item}
            when={item}
            day={day}
            over={item.end <= now}
            origin={false}
            use24Hour={use24Hour}
          />
        ))}
      </div>
    </Popover>
  )
}
