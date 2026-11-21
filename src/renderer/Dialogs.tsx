import { useState } from 'react'
import type { JSX } from 'react'

import type { BlockMode, CalendarChoice, EditScope } from '../shared/types'
import { useContactSuggestions } from './contact-suggestions'
import { EventForm } from './kit/forms/EventForm'
import type { EditorOptions, EditorResult } from './kit/forms/EventForm'
import { Question } from './kit/forms/FormDialog'
import type { Close } from './kit/forms/FormDialog'
import { BlockForm, LinkForm, TextPrompt } from './kit/forms/SmallForms'
import { openPopup } from './popup'

/** For recurring events: change only this occurrence or the whole series. */
const SCOPE_TITLES = {
  change: 'Change recurring event',
  delete: 'Delete recurring event',
  reply: 'Reply to recurring event',
}

export async function askScope(kind: keyof typeof SCOPE_TITLES): Promise<EditScope | null> {
  return openPopup<EditScope>((close) => (
    <Question
      title={SCOPE_TITLES[kind]}
      answers={[
        { label: 'All events', value: 'all', look: kind === 'delete' ? 'danger' : 'plain' },
        { label: 'This event', value: 'this', look: 'primary' },
      ]}
      onAnswer={close}
    />
  ))
}

const EMAIL_GUESTS = {
  change: 'Email the guests about this change?',
  invite: 'Email an invitation to the guests?',
  delete: 'Email the guests that the event is cancelled?',
}

/** For an event with guests: true to have Google email them, false to change it quietly, null to cancel. */
export async function askEmailGuests(kind: keyof typeof EMAIL_GUESTS): Promise<boolean | null> {
  return openPopup<boolean>((close) => (
    <Question
      title={EMAIL_GUESTS[kind]}
      description="Google sends the mail."
      answers={[
        { label: 'Don’t send', value: false },
        { label: 'Send', value: true, look: 'primary' },
      ]}
      onAnswer={close}
    />
  ))
}

/** Asks before a destructive action, with `note` under the question; resolves true only when confirmed. */
export async function confirmAction(question: string, action: string, note?: string): Promise<boolean> {
  const result = await openPopup<true>((close) => (
    <Question
      title={question}
      description={note}
      answers={[{ label: action, value: true, look: 'danger' }]}
      onAnswer={close}
    />
  ))
  return result === true
}

export async function openFeedDialog(): Promise<{ link: string; title: string } | null> {
  return openPopup((close) => <LinkForm close={close} />)
}

/** Asks for a line of text, or with `several` for a few. Resolves with the trimmed text, or null when cancelled. */
export async function promptText(title: string, label: string, value: string, several = false): Promise<string | null> {
  return openPopup<string>((close) => (
    <TextPrompt title={title} label={label} initial={value} several={several} close={close} />
  ))
}

/** Where to block an event, and whether the block shows its details. */
export async function openBlockDialog(
  title: string,
  calendars: CalendarChoice[],
): Promise<{ sourceId: string; mode: BlockMode } | null> {
  return openPopup((close) => <BlockForm title={title} calendars={calendars} close={close} />)
}

/** The event form with guests suggested from the contacts MyCal may read. */
function Editor({ options, close }: { options: EditorOptions; close: Close<EditorResult> }): JSX.Element {
  const [query, setQuery] = useState('')
  return (
    <EventForm
      options={options}
      guestSuggestions={useContactSuggestions(query)}
      onGuestQuery={setQuery}
      close={close}
    />
  )
}

export async function openEditor(options: EditorOptions): Promise<EditorResult | null> {
  return openPopup<EditorResult>((close) => <Editor options={options} close={close} />)
}
