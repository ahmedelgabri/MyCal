import { useRef, useState } from 'react'
import type { JSX } from 'react'

import { blockFields } from '../../../shared/block-fields'
import { isICloudSource, isMacSource, PROVIDER_LABELS } from '../../../shared/sources'
import { hasText } from '../../../shared/text'
import type { BlockMode, CalendarChoice, EventFields } from '../../../shared/types'
import { blockAction, blockChanges } from '../../block-changes'
import type { BlockChange } from '../../block-changes'
import { calendarOptions } from '../../calendar-options'
import { formatEventTime } from '../../dates'
import { Button } from '../Button'
import { CalendarCheck, CalendarGroup } from '../CalendarCheck'
import { Segmented } from '../Choices'
import type { Choice } from '../Choices'
import { DialogActions } from '../Dialog'
import { TextArea, TextField } from '../Field'
import { FormDialog, SaveActions } from './FormDialog'
import type { Close } from './FormDialog'

/** One line of text, such as a name. `close` gets the trimmed text. */
export function TextPrompt({
  title,
  label,
  initial,
  several = false,
  close,
}: {
  title: string
  label: string
  initial: string
  /** Room for a few lines, as for a note. Enter then starts a line, and ⌘Enter saves. */
  several?: boolean
  close: Close<string>
}): JSX.Element {
  const [text, setText] = useState(initial)
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  return (
    <FormDialog
      title={title}
      initialFocus={field}
      dirty={text !== initial}
      onClose={() => {
        close(null)
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          close(text.trim())
        }}
      >
        {several ? (
          <TextArea
            ref={field}
            aria-label={label}
            rows={3}
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.metaKey) e.currentTarget.form?.requestSubmit()
            }}
          />
        ) : (
          <TextField
            ref={field}
            type="text"
            aria-label={label}
            value={text}
            onFocus={(e) => {
              e.currentTarget.select()
            }}
            onChange={(e) => {
              setText(e.currentTarget.value)
            }}
          />
        )}
        <SaveActions onCancel={() => close(null)} />
      </form>
    </FormDialog>
  )
}

/** What a block shows, in the order the switch offers it. */
export const BLOCK_MODES: Choice<BlockMode>[] = [
  { value: 'busy', label: 'Busy' },
  { value: 'details', label: 'Details' },
]

interface BlockGroup {
  id: string
  name: string
  detail: string
  calendars: { sourceId: string; name: string; color: string }[]
}

/** The calendars by account, as lists show them, each account with where it is from. */
function blockGroups(calendars: CalendarChoice[]): BlockGroup[] {
  const groups: BlockGroup[] = []
  for (const option of calendarOptions(calendars)) {
    const provider = isMacSource(option.value)
      ? 'This Mac'
      : PROVIDER_LABELS[isICloudSource(option.value) ? 'icloud' : 'google']
    // A calendar named without its account, such as another person's, stands under where it is from.
    const group = option.group ?? { id: `from:${provider}`, name: provider }
    const calendar = { sourceId: option.value, name: option.label, color: option.color ?? '' }
    const last = groups.at(-1)
    if (last?.id === group.id) last.calendars.push(calendar)
    else groups.push({ id: group.id, name: group.name, detail: group.detail ?? '', calendars: [calendar] })
  }
  return groups
}

/** What stands at the end of a calendar's line: the switch while it is checked, or what saving does to its block. */
function BlockRowEnd({
  name,
  had,
  mode,
  onMode,
}: {
  name: string
  had: BlockMode | undefined
  mode: BlockMode | undefined
  onMode: (mode: BlockMode) => void
}): JSX.Element | null {
  if (mode !== undefined)
    return (
      <Segmented small label={`What the block on ${name} shows`} value={mode} options={BLOCK_MODES} onChange={onMode} />
    )
  if (had !== undefined) return <span className="text-xs text-(--mc-bad)">Removes the block</span>
  return null
}

function BlockPreview({ name, block, time }: { name: string; block: EventFields; time: string }): JSX.Element {
  return (
    <div
      role="group"
      aria-label={`Preview on ${name}`}
      aria-live="polite"
      className="col-span-full mb-1 ml-6 grid min-w-0 gap-0.5 rounded-(--mc-r-s) bg-(--mc-field) px-2.5 py-2 text-xs wrap-anywhere text-(--mc-text-2)"
    >
      <strong className="font-semibold text-(--mc-text)">{block.title}</strong>
      <span>{time}</span>
      {hasText(block.location) && <span>{block.location}</span>}
      {hasText(block.description) && <span className="whitespace-pre-wrap">{block.description}</span>}
    </div>
  )
}

/**
 * Where to block an event, on several calendars at once, and whether each block shows its details. A
 * calendar that holds a block of it already starts checked; `close` gets what changes.
 */
export function BlockForm({
  fields,
  use24Hour,
  calendars,
  blocked,
  picked = blocked,
  close,
}: {
  fields: EventFields
  use24Hour: boolean
  /** Where it can be blocked: the calendars the user can write to, but the event's own. */
  calendars: CalendarChoice[]
  /** The calendars that hold a block of it already, and what each block shows. */
  blocked: ReadonlyMap<string, BlockMode>
  /** What is checked when the dialog opens; by default the blocks there are. */
  picked?: ReadonlyMap<string, BlockMode>
  close: Close<BlockChange[]>
}): JSX.Element {
  const [picks, setPicks] = useState(picked)
  const changes = blockChanges(blocked, picks)
  const time = formatEventTime(fields, { use24Hour })
  const pick = (sourceId: string, mode: BlockMode | null): void => {
    setPicks((now) => {
      const next = new Map(now)
      if (mode === null) next.delete(sourceId)
      else next.set(sourceId, mode)
      return next
    })
  }
  return (
    <FormDialog
      title={`Block “${fields.title}”`}
      description={time}
      width="form"
      dirty={changes.length > 0}
      onClose={() => {
        close(null)
      }}
    >
      <div className="grid max-h-[min(42vh,380px)] gap-px overflow-y-auto">
        <h3 className="mb-1.5 font-medium">Destination calendars</h3>
        {blockGroups(calendars).map((group) => (
          <CalendarGroup key={group.id} name={group.name} detail={group.detail}>
            {group.calendars.map(({ sourceId, name, color }) => {
              const had = blocked.get(sourceId)
              const mode = picks.get(sourceId)
              return (
                <div
                  key={sourceId}
                  className="grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[9px] gap-y-1 rounded-(--mc-r-s) px-1.5 py-[3px] hover:bg-(--mc-hover) has-[label>input:focus-visible]:ring-2 has-[label>input:focus-visible]:ring-(--mc-ring) has-[label>input:focus-visible]:ring-inset"
                >
                  <label className="relative flex min-w-0 cursor-pointer items-center gap-[9px] self-stretch">
                    <CalendarCheck
                      checked={mode !== undefined}
                      color={color}
                      onChange={() => {
                        // Checked again, a block keeps what it showed.
                        pick(sourceId, mode === undefined ? (had ?? 'busy') : null)
                      }}
                    />
                    <span className="min-w-0 truncate">
                      {name}
                      {had !== undefined && <span className="text-xs text-(--mc-text-2)"> blocked already</span>}
                    </span>
                  </label>
                  <BlockRowEnd
                    name={name}
                    had={had}
                    mode={mode}
                    onMode={(next) => {
                      pick(sourceId, next)
                    }}
                  />
                  {mode !== undefined && <BlockPreview name={name} block={blockFields(fields, mode)} time={time} />}
                </div>
              )
            })}
          </CalendarGroup>
        ))}
      </div>
      <p className="text-xs text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text)">
        <b>Busy</b> shows only the time. <b>Details</b> copies the title, place and notes. Blocks follow changes to the
        original event.
      </p>
      <DialogActions>
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button look="primary" disabled={changes.length === 0} onClick={() => close(changes)}>
          {blockAction(changes)}
        </Button>
      </DialogActions>
    </FormDialog>
  )
}
