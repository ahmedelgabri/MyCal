import { cn } from 'cn'
import { Fragment, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import { TextField } from './Field'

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
  type?: 'search' | 'email'
  autoFocus?: boolean
  /**
   * Called for Enter, or a comma, when no result is there to pick: the text itself is the answer.
   * Without it those keys do nothing then.
   */
  onSubmit?: (query: string) => void
  /**
   * What to say when nothing matches. With it the list keeps one height, full or empty, so what holds
   * it does not change size as the user types. Without it the list is as tall as its results.
   */
  empty?: (query: string) => ReactNode
  /** More classes for the field, such as room for an icon at its start. */
  inputClassName?: string
  /** The group a result belongs to. Results of one group must follow each other; each group gets its name above it. */
  groupOf?: (item: T) => string
  /** True for a result that stands apart from those before it: a line is drawn above it. */
  apart?: (item: T) => boolean
  /** Something before the field, in its line, such as a looking glass. With it the field is a bar with no frame. */
  lead?: ReactNode
  /** A line under the results, such as the keys that work here. */
  footer?: ReactNode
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
  type = 'search',
  autoFocus = true,
  onSubmit,
  empty,
  inputClassName,
  groupOf,
  apart,
  lead,
  footer,
}: Props<T>): JSX.Element {
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, results])

  return (
    <>
      {lead === undefined ? (
        <TextField
          type={type}
          placeholder={placeholder}
          aria-label={inputLabel}
          className={inputClassName}
          autoFocus={autoFocus}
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
            } else if (e.key === 'Enter' || (e.key === ',' && onSubmit !== undefined)) {
              // Inside a form, Enter must not save the form.
              e.preventDefault()
              const picked = e.key === 'Enter' ? results[active] : undefined
              if (picked === undefined) onSubmit?.(query)
              else onPick(picked)
            }
          }}
        />
      ) : (
        <div className="flex h-13 shrink-0 items-center gap-2.5 border-b border-(--mc-line) px-4 text-(--mc-text-3) [&_svg]:size-4">
          {lead}
          <TextField
            type={type}
            placeholder={placeholder}
            aria-label={inputLabel}
            className={cn(
              'h-full bg-transparent px-0 text-[15px] shadow-none focus-visible:shadow-none',
              inputClassName,
            )}
            autoFocus={autoFocus}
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
              } else if (e.key === 'Enter' || (e.key === ',' && onSubmit !== undefined)) {
                // Inside a form, Enter must not save the form.
                e.preventDefault()
                const picked = e.key === 'Enter' ? results[active] : undefined
                if (picked === undefined) onSubmit?.(query)
                else onPick(picked)
              }
            }}
          />
        </div>
      )}
      <ul
        role="listbox"
        aria-label={listLabel}
        ref={list}
        hidden={results.length === 0}
        className={cn(empty ? 'h-72 overflow-y-auto' : 'max-h-72 overflow-y-auto', lead !== undefined && 'p-1.5')}
      >
        {results.map((item, i) => (
          <Fragment key={keyOf(item)}>
            {groupOf && (i === 0 || groupOf(item) !== groupOf(results[i - 1] as T)) && (
              <li role="presentation" className="px-2 pt-2 pb-1 text-[11.5px] text-(--mc-text-3)">
                {groupOf(item)}
              </li>
            )}
            {apart?.(item) === true && i > 0 && <li role="presentation" className="my-1 border-t border-(--mc-line)" />}
            <li
              role="option"
              aria-selected={i === active}
              className={cn(
                'flex cursor-default gap-2 rounded-(--mc-r-s) px-2 hover:bg-(--mc-hover) aria-selected:bg-(--mc-selected)',
                'items-center py-1.5',
              )}
              // Before the field loses the focus.
              onMouseDown={(e) => {
                e.preventDefault()
                onPick(item)
              }}
            >
              {children(item)}
            </li>
          </Fragment>
        ))}
      </ul>
      {empty && results.length === 0 && (
        <p role="status" className="grid h-72 place-content-center px-6 text-center text-(--mc-text-2)">
          {empty(query)}
        </p>
      )}
      {footer}
    </>
  )
}
