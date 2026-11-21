import type { JSX } from 'react'
import { useMemo, useState } from 'react'

import { formatTime } from './dates'
import { Popover } from './kit/Popover'
import { SearchList } from './kit/SearchList'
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
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.region}</span>
            <span className="text-muted-foreground tabular-nums">
              {entry.offset} · {formatTime(now, use24Hour, undefined, entry.zone)}
            </span>
          </>
        )}
      </SearchList>
    </Popover>
  )
}

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export async function openZonePicker(anchor: DOMRect, use24Hour: boolean): Promise<string | null> {
  return openPopup<string>((close) => <ZonePicker anchor={anchor} use24Hour={use24Hour} close={close} />)
}
