import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX } from 'react'

import type { Account, BlockMode, CalendarChoice, EditScope, EventFields } from '../shared/types'
import type { BlockChange } from './block-changes'
import { calendar, type RequestFailed } from './calendar-api'
import { DeleteRecurring } from './kit/forms/DeleteRecurring'
import { EventForm } from './kit/forms/EventForm'
import type { EditorOptions, EditorResult, RoomQuery } from './kit/forms/EventForm'
import { FormDialog, Question } from './kit/forms/FormDialog'
import type { Close } from './kit/forms/FormDialog'
import { GoogleForm, type GoogleSetupResult } from './kit/forms/GoogleForm'
import { ICloudForm } from './kit/forms/ICloudForm'
import { ImportForm } from './kit/forms/ImportForm'
import type { ImportChoice, ImportOptions } from './kit/forms/ImportForm'
import { MacRemovalNotice, type MoveTo } from './kit/forms/MacRemovalNotice'
import { BlockForm, TextPrompt } from './kit/forms/SmallForms'
import { ColorPicker, ZonePicker } from './kit/Pickers'
import { openPopup } from './popup'
import { useContactSuggestions, usePlaceSuggestions, useRoomSuggestions } from './suggestions'

/** For recurring events: change only this occurrence or the whole series. */
const SCOPE_TITLES = {
  change: 'Change recurring event',
  reply: 'Reply to recurring event',
}

export function askScope(kind: keyof typeof SCOPE_TITLES): Effect.Effect<EditScope | null> {
  return openPopup<EditScope>((close) => (
    <Question
      title={SCOPE_TITLES[kind]}
      answers={[
        { label: 'All events', value: 'all' },
        { label: 'This event', value: 'this', look: 'primary' },
      ]}
      onAnswer={close}
    />
  ))
}

/** What to delete of a repeating event: this one, or the whole series. */
export function askDeleteScope(title: string): Effect.Effect<EditScope | null> {
  return openPopup<EditScope>((close) => <DeleteRecurring title={title} onAnswer={close} />)
}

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
export function askEmailGuests(kind: keyof typeof EMAIL_GUESTS, icloud = false): Effect.Effect<boolean | null> {
  return openPopup<boolean>((close) => (
    <Question
      title={icloud ? ICLOUD_SCHEDULING[kind] : EMAIL_GUESTS[kind]}
      description={
        icloud ? 'iCloud may notify the guests. MyCal cannot make this change silently.' : 'Google sends the mail.'
      }
      answers={[
        ...(icloud ? [] : [{ label: 'Don’t send', value: false }]),
        { label: icloud ? 'Continue' : 'Send', value: true, look: 'primary' },
      ]}
      onAnswer={close}
    />
  ))
}

/** Asks before a destructive action, with `note` under the question; answers true only when confirmed. */
export function confirmAction(question: string, action: string, note?: string): Effect.Effect<true | null> {
  return openPopup<true>((close) => (
    <Question
      title={question}
      description={note}
      answers={[{ label: action, value: true, look: 'danger' }]}
      onAnswer={close}
    />
  ))
}

/** Asks whether to delete blocks or keep them as plain events. Keep is the main answer: it loses nothing. */
export function askAboutBlocks(question: string, note: string): Effect.Effect<'delete' | 'keep' | null> {
  return openPopup<'delete' | 'keep'>((close) => (
    <Question
      title={question}
      description={note}
      answers={[
        { label: 'Delete them', value: 'delete', look: 'danger' },
        { label: 'Keep them', value: 'keep', look: 'primary' },
      ]}
      onAnswer={close}
    />
  ))
}

/** Asks for a line of text, or with `several` for a few. Resolves with the trimmed text, or null when cancelled. */
export function promptText(title: string, label: string, value: string, several = false): Effect.Effect<string | null> {
  return openPopup<string>((close) => (
    <TextPrompt title={title} label={label} initial={value} several={several} close={close} />
  ))
}

/** Where to block an event, and what each block shows. Resolves with what changes, or null when cancelled. */
export function openBlockDialog(
  fields: EventFields,
  calendars: CalendarChoice[],
  blocked: ReadonlyMap<string, BlockMode>,
  use24Hour: boolean,
): Effect.Effect<BlockChange[] | null> {
  return openPopup((close) => (
    <BlockForm fields={fields} calendars={calendars} blocked={blocked} use24Hour={use24Hour} close={close} />
  ))
}

/** The event form with guests suggested from the contacts MyCal may read, and places for the location. */
function Editor({ options, close }: { options: EditorOptions; close: Close<EditorResult> }): JSX.Element {
  const [query, setQuery] = useState('')
  const [place, setPlace] = useState('')
  const [room, setRoom] = useState<RoomQuery | null>(null)
  return (
    <EventForm
      options={options}
      guestSuggestions={useContactSuggestions(query)}
      onGuestQuery={setQuery}
      placeSuggestions={usePlaceSuggestions(place)}
      onPlaceQuery={setPlace}
      roomSuggestions={useRoomSuggestions(room)}
      onRoomQuery={setRoom}
      close={close}
    />
  )
}

export function openEditor(options: EditorOptions): Effect.Effect<EditorResult | null> {
  return openPopup<EditorResult>((close) => <Editor options={options} close={close} />)
}

/** A small palette beside the anchor. Resolves with the picked color, or null when dismissed. */
export function openColorPicker(anchor: DOMRect, current: string): Effect.Effect<string | null> {
  return openPopup<string>((close) => <ColorPicker anchor={anchor} current={current} close={close} />)
}

/** Shows what is in a file and asks where it goes. Resolves with null when the user cancels. */
export function openImportDialog(options: ImportOptions): Effect.Effect<ImportChoice | null> {
  return openPopup((close) => <ImportForm {...options} close={close} />)
}

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export function openZonePicker(anchor: DOMRect, use24Hour: boolean): Effect.Effect<string | null> {
  return openPopup<string>((close) => <ZonePicker anchor={anchor} use24Hour={use24Hour} close={close} />)
}

export function openICloudSetup(reconnect: Pick<Account, 'id' | 'email'>): Effect.Effect<Account | null> {
  return openPopup<Account>((close) => (
    <FormDialog title="Reconnect iCloud" width="form" onClose={() => close(null)}>
      <ICloudForm
        reconnect={reconnect}
        connect={(email, password, id) => calendar.connectICloud(email, password, id)}
        onConnected={close}
      />
    </FormDialog>
  ))
}

/**
 * Says that calendars on this Mac go away. Resolves with the account to add instead, or null for later.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export function openMacRemovalNotice(): Effect.Effect<MoveTo | null> {
  return openPopup<MoveTo>((close) => <MacRemovalNotice onAnswer={close} />)
}

/** Asks for the Google client ID and secret. Resolves with whether they were saved or removed, or null. */
export const openGoogleSetup = (): Effect.Effect<GoogleSetupResult | null, RequestFailed> =>
  calendar
    .googleClient()
    .pipe(
      Effect.flatMap((status) =>
        openPopup<GoogleSetupResult>((close) => (
          <GoogleForm status={status} save={(client) => calendar.saveGoogleClient(client)} close={close} />
        )),
      ),
    )
