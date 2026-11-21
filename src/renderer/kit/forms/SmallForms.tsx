import { useRef, useState } from 'react'
import type { JSX } from 'react'

import type { BlockMode, CalendarChoice } from '../../../shared/types'
import { Button } from '../Button'
import { Choices } from '../Choices'
import type { Choice } from '../Choices'
import { DialogActions } from '../Dialog'
import { TextArea, TextField } from '../Field'
import { List } from '../List'
import { calendarOptions, FormDialog, Row } from './FormDialog'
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
        <DialogActions>
          <Button onClick={() => close(null)}>Cancel</Button>
          <Button look="primary" type="submit">
            Save
          </Button>
        </DialogActions>
      </form>
    </FormDialog>
  )
}

/** The link of a published calendar, and a name for it. */
export function LinkForm({ close }: { close: Close<{ link: string; title: string }> }): JSX.Element {
  const [link, setLink] = useState('')
  const [title, setTitle] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <FormDialog
      title="Add a calendar from a link"
      width="form"
      initialFocus={field}
      dirty={link !== '' || title !== ''}
      onClose={() => {
        close(null)
      }}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (link.trim() !== '') close({ link: link.trim(), title: title.trim() })
        }}
      >
        <p className="text-sm text-(--mc-text-2)">
          For a calendar that does not let apps sign in. Paste its private link, often called the iCal or ICS address.
          MyCal can show the calendar but not change it. Anyone who has the link can read the calendar, so MyCal keeps
          it encrypted.
        </p>
        <Row label="Link">
          <TextField
            ref={field}
            type="url"
            aria-label="Link"
            placeholder="https://… or webcal://…"
            value={link}
            onChange={(e) => {
              setLink(e.currentTarget.value)
            }}
          />
        </Row>
        <Row label="Name">
          <TextField
            type="text"
            aria-label="Name"
            placeholder="The calendar's own name"
            value={title}
            onChange={(e) => {
              setTitle(e.currentTarget.value)
            }}
          />
        </Row>
        <DialogActions>
          <Button onClick={() => close(null)}>Cancel</Button>
          <Button look="primary" type="submit">
            Add
          </Button>
        </DialogActions>
      </form>
    </FormDialog>
  )
}

const BLOCK_MODES: Choice<BlockMode>[] = [
  { value: 'busy', label: 'Busy', hint: 'Shows only "Busy" and the time' },
  { value: 'details', label: 'Copy details', hint: 'Shows the title, location and description' },
]

/** Where to block an event, and whether the block shows its details. */
export function BlockForm({
  title,
  calendars,
  close,
}: {
  title: string
  calendars: CalendarChoice[]
  close: Close<{ sourceId: string; mode: BlockMode }>
}): JSX.Element {
  const [sourceId, setSourceId] = useState(calendars[0]?.sourceId ?? '')
  const [mode, setMode] = useState<BlockMode>('busy')
  return (
    <FormDialog
      title={`Block “${title}”`}
      description="Puts a copy of this time on another calendar, so people who see only that one know you are busy."
      onClose={() => {
        close(null)
      }}
    >
      <Row label="Calendar">
        <List
          label="Calendar"
          className="w-full"
          value={sourceId}
          options={calendarOptions(calendars)}
          onChange={setSourceId}
        />
      </Row>
      <Choices label="What the block shows" value={mode} options={BLOCK_MODES} onChange={setMode} />
      <DialogActions>
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button look="primary" onClick={() => close({ sourceId, mode })}>
          Block time
        </Button>
      </DialogActions>
    </FormDialog>
  )
}
