import type { JSX } from 'react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { formatTime } from './dates'
import { openPopup, useDismiss, usePlacement } from './popup'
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
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)

  usePlacement(panel, anchor.left, anchor.bottom + 4)
  const inside = useCallback((target: Node) => panel.current?.contains(target) === true, [])
  const dismiss = useCallback(() => {
    close(null)
  }, [close])
  useDismiss(inside, dismiss)
  useLayoutEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, results])

  return (
    <div className="zone-picker" ref={panel}>
      <input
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
      <ul role="listbox" aria-label="Time zones" ref={list}>
        {results.map((entry, i) => (
          <li
            key={entry.zone}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => {
              e.preventDefault()
              close(entry.zone)
            }}
          >
            <span className="zone-picker-name">{entry.city}</span>
            <span className="zone-picker-region">{entry.region}</span>
            <span className="zone-picker-offset">
              {entry.offset} · {formatTime(now, use24Hour, undefined, entry.zone)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export async function openZonePicker(anchor: DOMRect, use24Hour: boolean): Promise<string | null> {
  return openPopup<string>((close) => <ZonePicker anchor={anchor} use24Hour={use24Hour} close={close} />)
}
