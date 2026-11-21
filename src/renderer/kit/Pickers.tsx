import { useMemo, useState } from 'react'
import type { JSX } from 'react'

import { formatTime } from '../dates'
import { searchZones, zoneCatalog } from '../zone-columns'
import { Popover } from './Popover'
import { SearchList } from './SearchList'

/** Google Calendar's calendar colors, so a color picked here looks familiar there too. */
const CALENDAR_COLORS = [
  '#d50000',
  '#e67c73',
  '#f4511e',
  '#f6bf26',
  '#33b679',
  '#0b8043',
  '#039be5',
  '#3f51b5',
  '#7986cb',
  '#8e24aa',
  '#795548',
  '#616161',
]

/** A small palette beside the anchor. `close` gets the picked color. */
export function ColorPicker({
  anchor,
  current,
  close,
}: {
  anchor: DOMRect
  current: string
  close: (color: string | null) => void
}): JSX.Element {
  return (
    <Popover
      anchor={anchor}
      side="bottom"
      align="end"
      label="Calendar color"
      className="w-auto"
      onClose={() => {
        close(null)
      }}
    >
      {/* main.tsx keeps a peeking sidebar open while the pointer is in here. */}
      <div className="grid grid-cols-6 gap-1.5" role="listbox" aria-label="Colors" data-color-picker>
        {CALENDAR_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="size-5.5 rounded-full outline-offset-2 aria-selected:outline-2 aria-selected:outline-(--mc-text)"
            style={{ background: color }}
            role="option"
            aria-label={color}
            aria-selected={color.toLowerCase() === current.toLowerCase()}
            onClick={() => {
              close(color)
            }}
          />
        ))}
      </div>
    </Popover>
  )
}

const MAX_RESULTS = 60

/** A search box over the time zones, each with its offset and the time there now. `close` gets the zone ID. */
export function ZonePicker({
  anchor,
  use24Hour,
  close,
}: {
  anchor: DOMRect
  use24Hour: boolean
  close: (zone: string | null) => void
}): JSX.Element {
  const now = useMemo(() => new Date(), [])
  const catalog = useMemo(() => zoneCatalog(now), [now])
  const [query, setQuery] = useState('')
  const results = useMemo(() => searchZones(catalog, query).slice(0, MAX_RESULTS), [catalog, query])

  return (
    <Popover
      anchor={anchor}
      side="bottom"
      label="Add time zone"
      className="w-80 gap-2"
      onClose={() => {
        close(null)
      }}
    >
      <SearchList
        placeholder="Search city, country or GMT+2"
        inputLabel="Search time zones"
        listLabel="Time zones"
        query={query}
        onQuery={setQuery}
        results={results}
        keyOf={(entry) => entry.zone}
        onPick={(entry) => {
          close(entry.zone)
        }}
      >
        {(entry) => (
          <>
            <span className="font-medium">{entry.city}</span>
            <span className="min-w-0 flex-1 truncate text-(--mc-text-2)">{entry.region}</span>
            <span className="text-(--mc-text-2) [font-variant-numeric:var(--mc-numeric)]">
              {entry.offset} · {formatTime(now, use24Hour, undefined, entry.zone)}
            </span>
          </>
        )}
      </SearchList>
    </Popover>
  )
}
