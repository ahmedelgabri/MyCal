import type { JSX } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { AnchoredPopover } from './AnchoredPopover'
import { Input } from './components/ui/input'
import { formatTime } from './dates'
import { openPopup } from './popup'
import { searchZones, zoneCatalog } from './zone-columns'

const MAX_RESULTS = 60

function ZonePicker({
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
  const [active, setActive] = useState(0)
  const results = useMemo(() => searchZones(catalog, query).slice(0, MAX_RESULTS), [catalog, query])
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, results])

  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      label="Add time zone"
      className="w-80 gap-2"
      onClose={() => {
        close(null)
      }}
    >
      <Input
        type="search"
        placeholder="Search city, country or GMT+2"
        aria-label="Search time zones"
        // The picker opens to be typed into.
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive(Math.min(Math.max(active + step, 0), results.length - 1))
          } else if (e.key === 'Enter') {
            close(results[active]?.zone ?? null)
          }
        }}
      />
      <ul role="listbox" aria-label="Time zones" ref={list} className="max-h-64 overflow-y-auto">
        {results.map((entry, i) => (
          <li
            key={entry.zone}
            role="option"
            aria-selected={i === active}
            className="flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1 hover:bg-accent aria-selected:bg-accent"
            onMouseDown={(e) => {
              e.preventDefault()
              close(entry.zone)
            }}
          >
            <span className="font-medium">{entry.city}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.region}</span>
            <span className="text-muted-foreground tabular-nums">
              {entry.offset} · {formatTime(now, use24Hour, undefined, entry.zone)}
            </span>
          </li>
        ))}
      </ul>
    </AnchoredPopover>
  )
}

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export async function openZonePicker(anchor: DOMRect, use24Hour: boolean): Promise<string | null> {
  return openPopup<string>((close) => <ZonePicker anchor={anchor} use24Hour={use24Hour} close={close} />)
}
