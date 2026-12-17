import { Select } from '@base-ui/react/select'
import { useState } from 'react'
import type { JSX } from 'react'

import { cn } from './cn'
import { Tick, UpDown } from './icons'
import type { ListGroup, ListOption } from './list-option'
import { useStage } from './Stage'

interface Group<Value extends string> {
  group: ListGroup | undefined
  options: ListOption<Value>[]
}

function groupsOf<Value extends string>(options: ListOption<Value>[]): Group<Value>[] {
  const groups: Group<Value>[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last && last.group?.id === option.group?.id) last.options.push(option)
    else groups.push({ group: option.group, options: [option] })
  }
  return groups
}

function Content<Value extends string>({
  option,
  withHint,
}: {
  option: ListOption<Value>
  /** In the field. In the list a group's name already says it. */
  withHint: boolean
}): JSX.Element {
  return (
    <>
      {option.color !== undefined && (
        <span className="size-2.5 shrink-0 rounded-(--mc-check-r)" style={{ background: option.color }} />
      )}
      <span className="min-w-0 truncate">
        {option.label}
        {withHint && option.hint !== undefined && <span className="text-(--mc-text-2)"> {option.hint}</span>}
      </span>
    </>
  )
}

const STILL_CLOSES = new Set<string>(['item-press', 'trigger-press', 'escape-key'])

/** A list to pick one option from, named by `label` for screen readers and tests. */
export function List<Value extends string>({
  label,
  name,
  value,
  options,
  onChange,
  compact = false,
  className,
}: {
  label: string
  name?: string
  value: Value
  options: ListOption<Value>[]
  onChange: (value: Value) => void
  compact?: boolean
  className?: string
}): JSX.Element {
  const chosen = options.find((option) => option.value === value)
  const stage = useStage()
  const [open, setOpen] = useState(false)
  return (
    <Select.Root
      modal={stage === null}
      // A still closes by its own hand or by a person's click outside it. Another still's steps are events
      // sent by code, not trusted, and must not close it.
      open={stage ? open : undefined}
      onOpenChange={(next, { reason, event }) => {
        if (next || STILL_CLOSES.has(reason) || (reason === 'outside-press' && event.isTrusted)) setOpen(next)
      }}
      name={name}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next)
      }}
    >
      <Select.Trigger
        aria-label={label}
        className={cn(
          'flex h-(--mc-control-h) max-w-full min-w-0 items-center gap-2 rounded-(--mc-r-m) bg-(--mc-input) px-2 text-(length:--mc-control-text) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-disabled:opacity-50',
          compact && 'gap-1 bg-transparent px-0.5 shadow-none hover:bg-(--mc-hover)',
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {chosen && <Content option={chosen} withHint={!compact} />}
        </span>
        <UpDown className="size-3.5 shrink-0 text-(--mc-text-2)" />
      </Select.Trigger>
      {/* In a still the list floats over the stage: its portal's own element takes no room there. */}
      <Select.Portal container={stage ?? undefined} className={stage ? 'contents' : undefined}>
        <Select.Positioner
          sideOffset={4}
          alignItemWithTrigger={false}
          positionMethod={stage ? 'fixed' : 'absolute'}
          className="z-50"
        >
          <Select.Popup
            aria-label={label}
            finalFocus={stage === null}
            className="mc-appear max-h-(--available-height) max-w-(--available-width) min-w-(--anchor-width) overflow-y-auto rounded-(--mc-r-l) bg-(--mc-surface) p-1 text-(length:--mc-control-text) text-(--mc-text) shadow-(--mc-shadow) outline-none"
          >
            {groupsOf(options).map(({ group, options: inGroup }, at) => (
              <Select.Group key={group?.id ?? at} className={cn(at > 0 && 'mt-1 border-t border-(--mc-line) pt-1')}>
                {group !== undefined && (
                  <Select.GroupLabel className="flex items-baseline justify-between gap-3 px-2 py-1 text-(--mc-text-2)">
                    {group.name}
                    {group.detail !== undefined && (
                      <small className="text-[11px] text-(--mc-text-3)">{group.detail}</small>
                    )}
                  </Select.GroupLabel>
                )}
                {inGroup.map((option) => (
                  <Select.Item
                    key={option.value}
                    value={option.value}
                    className="flex min-h-7 cursor-default items-center gap-2 rounded-(--mc-r-s) px-2 outline-none select-none data-highlighted:bg-(--mc-hover)"
                  >
                    <Select.ItemText className="flex min-w-0 flex-1 items-center gap-2">
                      <Content option={option} withHint={option.group === undefined} />
                    </Select.ItemText>
                    <Select.ItemIndicator>
                      <Tick className="size-3.5 stroke-2" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Group>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}
