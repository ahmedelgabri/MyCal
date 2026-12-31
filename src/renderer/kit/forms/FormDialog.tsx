import { useState } from 'react'
import type { JSX, ReactNode, RefObject } from 'react'

import { Button } from '../Button'
import type { Style } from '../Button'
import { cn } from '../cn'
import { Dialog, DialogActions } from '../Dialog'

/** What a dialog gives back: a value, or null when the user left it. */
export type Close<T> = (value: T | null) => void

const EMAIL_GUESTS = {
  change: 'Email the guests about this change?',
  invite: 'Email an invitation to the guests?',
  delete: 'Email the guests that the event is cancelled?',
}

const ICLOUD_SCHEDULING = {
  change: 'Change this iCloud meeting?',
  invite: 'Invite guests to this iCloud meeting?',
  delete: 'Cancel this iCloud meeting?',
}

/** iCloud handles its own scheduling. Only Google offers a silent change. */
export type GuestChange = keyof typeof EMAIL_GUESTS

export function GuestQuestion({
  kind,
  icloud,
  onAnswer,
}: {
  kind: GuestChange
  icloud: boolean
  onAnswer: Close<boolean>
}): JSX.Element {
  return (
    <Question
      title={icloud ? ICLOUD_SCHEDULING[kind] : EMAIL_GUESTS[kind]}
      description={
        icloud ? 'iCloud may notify the guests. MyCal cannot make this change silently.' : 'Google sends the mail.'
      }
      answers={[
        ...(icloud ? [] : [{ label: 'Don’t send', value: false }]),
        { label: icloud ? 'Continue' : 'Send', value: true, look: 'primary' },
      ]}
      onAnswer={onAnswer}
    />
  )
}

export interface Answer<T> {
  label: string
  value: T
  look?: Style['look']
}

/**
 * A question with a button for each answer and Cancel before them. `onAnswer` gets the value of the
 * button, or null for Cancel, Escape and a click outside.
 */
export function Question<T>({
  title,
  description,
  answers,
  onAnswer,
}: {
  title: string
  description?: ReactNode
  answers: Answer<T>[]
  onAnswer: Close<T>
}): JSX.Element {
  return (
    <Dialog
      title={title}
      description={description}
      onClose={() => {
        onAnswer(null)
      }}
    >
      <DialogActions>
        <Button
          onClick={() => {
            onAnswer(null)
          }}
        >
          Cancel
        </Button>
        {answers.map((answer) => (
          <Button
            key={answer.label}
            look={answer.look}
            onClick={() => {
              onAnswer(answer.value)
            }}
          >
            {answer.label}
          </Button>
        ))}
      </DialogActions>
    </Dialog>
  )
}

/**
 * A dialog that holds a form. A click outside does not close it: what was typed must not be lost to a
 * stray click. When the form is `dirty`, Escape asks before it throws the changes away.
 */
export function FormDialog({
  title,
  description,
  width,
  padded,
  className,
  hideTitle,
  initialFocus,
  dirty = false,
  onClose,
  children,
}: {
  title: string
  description?: ReactNode
  width?: 'question' | 'form' | 'event' | 'wide'
  padded?: boolean
  className?: string
  /** For a form whose first field is its heading; the title is still read out. */
  hideTitle?: boolean
  /** The field to start in; the first control by default. */
  initialFocus?: RefObject<HTMLElement | null>
  /** The user changed something in the form. */
  dirty?: boolean
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const [asking, setAsking] = useState(false)
  return (
    <Dialog
      title={title}
      description={description}
      width={width}
      padded={padded}
      className={className}
      hideTitle={hideTitle}
      initialFocus={initialFocus}
      keepOnClickOutside
      onClose={() => {
        if (dirty) setAsking(true)
        else onClose()
      }}
    >
      {children}
      {asking && (
        <Question
          title="Discard your changes?"
          answers={[{ label: 'Discard', value: true, look: 'danger' }]}
          onAnswer={(discard) => {
            setAsking(false)
            if (discard === true) onClose()
          }}
        />
      )}
    </Dialog>
  )
}

/** The buttons at the end of a form: Cancel, and Save, which submits it. `children` go before them. */
export function SaveActions({ onCancel, children }: { onCancel: () => void; children?: ReactNode }): JSX.Element {
  return (
    <DialogActions>
      {children}
      <Button onClick={onCancel}>Cancel</Button>
      <Button look="primary" type="submit">
        Save
      </Button>
    </DialogActions>
  )
}

/**
 * One line of a form. Its name stands above its controls; with an `icon` the icon stands before them
 * and the name is only for a screen reader and a tooltip; `beside` puts the name before them in a narrow
 * column, for the lines that hang under another line.
 */
export function Row({
  label,
  icon,
  beside = false,
  error,
  children,
}: {
  label: string
  /** What the line is about, as a picture. An empty one keeps the line in step with those that have one. */
  icon?: ReactNode
  beside?: boolean
  /** What is wrong with the value in this line; it is said right under it. */
  error?: string
  children: ReactNode
}): JSX.Element {
  const columns = icon !== undefined || beside
  return (
    <div
      className={cn(
        'grid gap-x-2.5 gap-y-1',
        columns && 'items-center',
        icon !== undefined && 'grid-cols-[22px_1fr]',
        beside && 'grid-cols-[3rem_1fr]',
      )}
    >
      {icon === undefined ? (
        <span className="text-(--mc-text-2)">{label}</span>
      ) : (
        // At the first control's line, also when the row is taller: a list of guests, or a few lines of text.
        <span
          className="flex h-(--mc-control-h) items-center self-start text-(--mc-text-3) [&_svg]:size-4"
          title={label}
        >
          {icon}
        </span>
      )}
      <div className="flex min-w-0 items-center gap-2">{children}</div>
      {error !== undefined && (
        <p role="alert" className={cn('text-(--mc-bad)', columns && 'col-start-2')}>
          {error}
        </p>
      )}
    </div>
  )
}
