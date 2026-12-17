import { Fragment, useId, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'

import { cn } from './cn'
import { ChipField, TextField } from './Field'
import { useStage } from './Stage'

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
  type?: 'search' | 'email' | 'text'
  autoFocus?: boolean
  /**
   * Called for Enter, or a comma, when no result is there to pick: the text itself is the answer.
   * Without it those keys do nothing then.
   */
  onSubmit?: (query: string) => void
  /** In a list of addresses, Tab accepts the current entry and only leaves an empty field. */
  submitOnTab?: boolean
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
  /** What was added already, such as guests: drawn in the field, before the text. */
  chips?: ReactNode
  /** The field holds a wrong value. */
  invalid?: boolean
  /**
   * The results float under the field while it has the focus, over what follows it, as a list that drops
   * down; above the field where there is no room under it. Without it they take their own room.
   */
  floating?: boolean
  /** The result marked when the list opens, such as the value a setting has now; the first by default. */
  activeAtStart?: number
  /** Backspace in the empty field: a step back, where there is one to go back to. */
  onBack?: () => void
}

/** The results, each group under its name, the active one marked. */
function Results<T>({
  listId,
  results,
  active,
  keyOf,
  groupOf,
  apart,
  onPick,
  children,
}: Pick<Props<T>, 'results' | 'keyOf' | 'groupOf' | 'apart' | 'onPick' | 'children'> & {
  listId: string
  active: number
}): JSX.Element {
  return (
    <>
      {results.map((item, i) => (
        <Fragment key={keyOf(item)}>
          {groupOf && (i === 0 || groupOf(item) !== groupOf(results[i - 1] as T)) && (
            <li role="presentation" className="px-2 pt-2 pb-1 text-[11.5px] text-(--mc-text-3)">
              {groupOf(item)}
            </li>
          )}
          {apart?.(item) === true && i > 0 && <li role="presentation" className="my-1 border-t border-(--mc-line)" />}
          <li
            id={`${listId}-${i}`}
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
    </>
  )
}

/** The field as it stands: plain, with chips before its text, or as a bar after `lead`. */
function FieldFrame({
  chips,
  lead,
  invalid,
  inputClassName,
  children: field,
}: Pick<Props<unknown>, 'chips' | 'lead' | 'invalid' | 'inputClassName'> & {
  children: (className: string | undefined, bare?: boolean) => JSX.Element
}): JSX.Element {
  if (chips !== undefined)
    return (
      <ChipField chips={chips} invalid={invalid}>
        {field(cn('h-(--mc-control-h-s) w-auto min-w-24 flex-1 px-1.5', inputClassName), true)}
      </ChipField>
    )
  if (lead === undefined) return field(inputClassName)
  return (
    <div className="flex h-13 shrink-0 items-center gap-2.5 border-b border-(--mc-line) px-4 text-(--mc-text-3) [&_svg]:size-4">
      {lead}
      {field(cn('h-full px-0 text-[15px]', inputClassName), true)}
    </div>
  )
}

const picksResult = (event: KeyboardEvent<HTMLInputElement>, query: string, submitOnTab?: boolean): boolean =>
  event.key === 'Enter' || (submitOnTab === true && event.key === 'Tab' && !event.shiftKey && query.trim() !== '')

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
  submitOnTab,
  empty,
  inputClassName,
  groupOf,
  apart,
  lead,
  footer,
  chips,
  invalid = false,
  floating = false,
  activeAtStart = 0,
  onBack,
}: Props<T>): JSX.Element {
  const [active, setActive] = useState(activeAtStart)
  const clampedActive = results.length === 0 ? -1 : Math.min(Math.max(active, 0), results.length - 1)
  const list = useRef<HTMLUListElement>(null)
  const still = useStage() !== null
  const [focused, setFocused] = useState(false)
  // A still has no focus to give, and shows the list as it is while typing. A list that drops down
  // goes away once the field is empty, such as after a pick.
  const open = results.length > 0 && (!floating || ((focused || still) && query.trim() !== ''))
  const listId = `mc-list-${useId().replaceAll(/[^\w-]/gu, '')}`
  const anchor = `--${listId}`
  // In the top layer, so nothing around the field cuts it off, such as the edge of a dialog that scrolls.
  useLayoutEffect(() => {
    const popover = list.current
    if (!floating || !popover) return
    if (open !== popover.matches(':popover-open')) popover.togglePopover(open)
  }, [floating, open])
  useLayoutEffect(() => {
    // A still must not scroll the page to itself.
    if (!still) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [clampedActive, results, still])

  const field = (className: string | undefined, bare = false): JSX.Element => (
    <TextField
      bare={bare}
      type={type}
      placeholder={placeholder}
      aria-label={inputLabel}
      aria-invalid={invalid || undefined}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open ? `${listId}-${clampedActive}` : undefined}
      className={className}
      onFocus={() => {
        setFocused(true)
      }}
      onBlur={() => {
        setFocused(false)
      }}
      autoFocus={autoFocus && !still}
      value={query}
      onChange={(e) => {
        onQuery(e.currentTarget.value)
        setActive(0)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Backspace' && query === '' && onBack !== undefined) {
          e.preventDefault()
          onBack()
          return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          if (results.length === 0) return
          const step = e.key === 'ArrowDown' ? 1 : -1
          setActive(Math.min(Math.max(clampedActive + step, 0), results.length - 1))
          return
        }
        const pick = picksResult(e, query, submitOnTab)
        if (!pick && (e.key !== ',' || onSubmit === undefined)) return
        const picked = pick && open && clampedActive >= 0 ? results[clampedActive] : undefined
        // With nothing to pick and nothing to do with the text, Enter goes on to the form, which saves.
        if (picked === undefined && onSubmit === undefined) return
        // Otherwise, inside a form, Enter must not save the form.
        e.preventDefault()
        if (picked === undefined) onSubmit?.(query)
        else onPick(picked)
      }}
    />
  )

  const fields = (
    <FieldFrame chips={chips} lead={lead} invalid={invalid} inputClassName={inputClassName}>
      {field}
    </FieldFrame>
  )

  return (
    <>
      {floating ? (
        <div className="w-full min-w-0" style={{ anchorName: anchor }}>
          {fields}
        </div>
      ) : (
        fields
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={listLabel}
        ref={list}
        popover={floating ? 'manual' : undefined}
        hidden={!floating && !open}
        style={floating ? { positionAnchor: anchor } : undefined}
        className={cn(
          empty ? 'h-72 overflow-y-auto' : 'max-h-72 overflow-y-auto',
          lead !== undefined && 'p-1.5',
          floating &&
            'm-0 my-1 rounded-(--mc-r-l) border-0 bg-(--mc-surface) p-1 text-(length:--mc-control-text) text-(--mc-text) shadow-(--mc-shadow) [inset:auto] [top:anchor(bottom)] [left:anchor(left)] [width:anchor-size(width)] [position-try-fallbacks:flip-block]',
        )}
      >
        <Results
          listId={listId}
          results={results}
          active={clampedActive}
          keyOf={keyOf}
          groupOf={groupOf}
          apart={apart}
          onPick={onPick}
        >
          {children}
        </Results>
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
