import { useState } from 'react'
import type { JSX, ReactNode, RefObject } from 'react'

import type { CalendarChoice } from '../../../shared/types'
import { Button } from '../Button'
import type { Style } from '../Button'
import { Dialog, DialogActions } from '../Dialog'
import type { ListOption } from '../List'

/** What a dialog gives back: a value, or null when the user left it. */
export type Close<T> = (value: T | null) => void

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
  initialFocus,
  dirty = false,
  onClose,
  children,
}: {
  title: string
  description?: ReactNode
  width?: 'question' | 'form' | 'wide'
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

/** One line of a form: what it is at the left, its controls at the right. */
export function Row({
  label,
  error,
  children,
}: {
  label: string
  /** What is wrong with the value in this line; it is said right under it. */
  error?: string
  children: ReactNode
}): JSX.Element {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-1">
      <span className="text-(--mc-text-2)">{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
      {error !== undefined && (
        <p role="alert" className="col-start-2 text-(--mc-bad)">
          {error}
        </p>
      )}
    </div>
  )
}

export const calendarOptions = (calendars: CalendarChoice[]): ListOption<string>[] =>
  calendars.map((c) => ({ label: c.label, value: c.sourceId }))
