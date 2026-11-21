import { useMemo, useState } from 'react'
import type { CSSProperties, JSX } from 'react'

import { formatTime } from '../dates'
import { searchZones, zoneCatalog } from '../zone-columns'
import { TextField } from './Field'
import { Tick } from './icons'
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

const HEX = /^#?[0-9a-f]{6}$/iu

/** A small palette beside the anchor, and a field for any other color. `close` gets the picked color. */
export function ColorPicker({
  anchor,
  current,
  close,
}: {
  anchor: DOMRect
  current: string
  close: (color: string | null) => void
}): JSX.Element {
  const [typed, setTyped] = useState(current.toUpperCase())
  const valid = HEX.test(typed)
  return (
    <Popover
      anchor={anchor}
      side="bottom"
      align="end"
      label="Calendar color"
      className="w-auto gap-2.5 p-3"
      onClose={() => {
        close(null)
      }}
    >
      {/* main.tsx keeps a peeking sidebar open while the pointer is in here. */}
      <div className="grid grid-cols-[repeat(6,22px)] gap-2" role="listbox" aria-label="Colors" data-color-picker>
        {CALENDAR_COLORS.map((color) => {
          const picked = color.toLowerCase() === current.toLowerCase()
          return (
            <button
              key={color}
              type="button"
              className="grid size-5.5 place-items-center rounded-(--mc-swatch-r) text-white outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) aria-selected:shadow-[0_0_0_2px_var(--mc-surface),0_0_0_3.5px_var(--swatch)]"
              style={{ background: color, '--swatch': color } as CSSProperties}
              role="option"
              aria-label={color}
              aria-selected={picked}
              onClick={() => {
                close(color)
              }}
            >
              {picked && <Tick className="size-3 stroke-[2.2]" />}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-2" data-color-picker>
        <span
          aria-hidden
          className="size-4 shrink-0 rounded-(--mc-swatch-r)"
          style={{ background: valid ? `#${typed.replace('#', '')}` : current }}
        />
        <TextField
          aria-label="Color as hex"
          className="h-7 w-0 flex-1 uppercase"
          spellCheck={false}
          maxLength={7}
          value={typed}
          aria-invalid={!valid}
          onChange={(e) => {
            setTyped(e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && valid) close(`#${typed.replace('#', '').toLowerCase()}`)
          }}
        />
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
