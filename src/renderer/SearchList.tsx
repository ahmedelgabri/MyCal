import { useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import { Input } from './components/ui/input'

interface Props<T> {
  placeholder: string
  /** What the search field is for, for assistive technology. */
  inputLabel: string
  /** What the list holds, for assistive technology. */
  listLabel: string
  query: string
  onQuery: (query: string) => void
  /** What matches the query, best first. */
  results: T[]
  keyOf: (item: T) => string
  onPick: (item: T) => void
  /** How one result looks. */
  children: (item: T) => ReactNode
}

/**
 * A search field over a list of results: type to narrow it, the arrow keys move through it, and Enter or
 * a click picks. The focus stays in the field the whole time.
 */
export function SearchList<T>({
  placeholder,
  inputLabel,
  listLabel,
  query,
  onQuery,
  results,
  keyOf,
  onPick,
  children,
}: Props<T>): JSX.Element {
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, results])

  return (
    <>
      <Input
        type="search"
        placeholder={placeholder}
        aria-label={inputLabel}
        // The list opens to be typed into.
        autoFocus
        value={query}
        onChange={(e) => {
          onQuery(e.currentTarget.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive(Math.min(Math.max(active + step, 0), results.length - 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const picked = results[active]
            if (picked !== undefined) onPick(picked)
          }
        }}
      />
      <ul role="listbox" aria-label={listLabel} ref={list} className="max-h-72 overflow-y-auto">
        {results.map((item, i) => (
          <li
            key={keyOf(item)}
            role="option"
            aria-selected={i === active}
            className="flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1 hover:bg-accent aria-selected:bg-accent"
            // Before the field loses the focus.
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(item)
            }}
          >
            {children(item)}
          </li>
        ))}
      </ul>
    </>
  )
}
