import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { useToolbarTheme } from '../../../../.storybook/toolbar-theme'
import type { BlockMode, CalendarChoice, ImportedEvent } from '../../../shared/types'
import { DEFAULT_SETTINGS } from '../../settings'
import { EventForm } from './EventForm'
import { Question } from './FormDialog'
import { GoogleForm } from './GoogleForm'
import { GuestSuggestionsSetup } from './GuestSuggestionsSetup'
import { ImportForm } from './ImportForm'
import { SettingsForm } from './SettingsForm'
import { BlockForm, TextPrompt } from './SmallForms'

const meta = { title: 'Forms', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const later = async (): Promise<void> => undefined

const CALENDARS: CalendarChoice[] = [
  { sourceId: 'google:work', label: 'Work · lena@studio.example', color: '#3b78e7', specialTypes: true },
  { sourceId: 'google:offsites', label: 'Team offsites · lena@studio.example', color: '#1e8e5a' },
  { sourceId: 'mac:home', label: 'Home · iCloud', color: '#e0523d' },
]

const FIELDS = {
  title: 'Design review',
  start: '2026-11-24T14:00:00+01:00',
  end: '2026-11-24T15:00:00+01:00',
  allDay: false,
  busy: true,
}

const PEOPLE = [
  { email: 'jonas@studio.example', name: 'Jonas Sørensen' },
  { email: 'joanna.meyer@analog.example', name: 'Joanna Meyer' },
]

const imported = (uid: string, title: string, day: number, hour: number): ImportedEvent => ({
  uid,
  title,
  start: `2026-12-0${day}T${String(hour).padStart(2, '0')}:00:00+01:00`,
  end: `2026-12-0${day}T${String(hour + 1).padStart(2, '0')}:00:00+01:00`,
  allDay: false,
  busy: true,
  guests: 0,
})

const OFFSITE = [
  imported('a', 'Arrival and coffee', 3, 9),
  imported('b', 'Where we are', 3, 10),
  imported('c', 'Dinner', 3, 19),
  imported('d', 'Workshops', 4, 9),
]

/** A new event on a calendar that allows the special types: the Type list is there. */
export const NewEvent: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        title: 'New event',
        fields: { ...FIELDS, title: '' },
        calendars: CALENDARS,
        sourceId: 'google:work',
        creating: true,
      }}
      guestSuggestions={PEOPLE}
      close={nothing}
    />
  ),
}

/** An existing event with guests. Change something and press Escape to see the question. */
export const EditEvent: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        title: 'Edit event',
        fields: { ...FIELDS, location: 'Room 4, second floor', guests: ['alicia@analog.example'] },
        calendars: CALENDARS,
        sourceId: 'google:work',
      }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
}

/** A calendar on this Mac has no guests row: macOS does not let an app invite people. */
export const EventOnThisMac: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{ title: 'Edit event', fields: FIELDS, calendars: CALENDARS, sourceId: 'mac:home' }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
}

/** Where "Design review", on Work, can be blocked: as in the mockup. */
const BLOCK_ON: CalendarChoice[] = [
  { sourceId: 'google:offsites', label: 'Team offsites · lena@studio.example', color: '#1e8e5a' },
  { sourceId: 'google:clients', label: 'Clients · lena@studio.example', color: '#d9822b' },
  { sourceId: 'mac:home', label: 'Home · iCloud', color: '#e0523d' },
  { sourceId: 'mac:family', label: 'Family · iCloud', color: '#8e5bd0' },
]

const BLOCK_ON_MANY: CalendarChoice[] = [
  ...BLOCK_ON,
  { sourceId: 'google:launch', label: 'Launch · lena@studio.example', color: '#3b78e7' },
  { sourceId: 'google:hiring', label: 'Hiring · lena@studio.example', color: '#c2569a' },
  { sourceId: 'google:mira', label: 'Mira · mira@home.example', color: '#0f9d9a' },
  { sourceId: 'google:trips', label: 'Trips · mira@home.example', color: '#b08a00' },
  { sourceId: 'google:school', label: 'School · mira@home.example', color: '#5b6ee1' },
  { sourceId: 'mac:gym', label: 'Gym · iCloud', color: '#34a853' },
  { sourceId: 'mac:books', label: 'Book club · iCloud', color: '#a0522d' },
  { sourceId: 'mac:local', label: 'Errands · On My Mac', color: '#8e8e93' },
  { sourceId: 'mac:garden', label: 'Garden · On My Mac', color: '#6b8e23' },
]

const modes = (entries: [string, BlockMode][]): ReadonlyMap<string, BlockMode> => new Map(entries)

/** Nothing checked yet: the button waits for a pick. */
export const BlockNothingPicked: Story = {
  render: (): JSX.Element => (
    <BlockForm title="Design review" calendars={BLOCK_ON} blocked={modes([])} close={nothing} />
  ),
}

/** Two new blocks, one of them with the details: "Block on 2 calendars". */
export const BlockOnTwo: Story = {
  render: (): JSX.Element => (
    <BlockForm
      title="Design review"
      calendars={BLOCK_ON}
      blocked={modes([])}
      picked={modes([
        ['google:offsites', 'details'],
        ['mac:home', 'busy'],
      ])}
      close={nothing}
    />
  ),
}

/** Family holds a block already: it starts checked, with its mode. */
export const BlockedAlready: Story = {
  render: (): JSX.Element => (
    <BlockForm title="Design review" calendars={BLOCK_ON} blocked={modes([['mac:family', 'busy']])} close={nothing} />
  ),
}

/** Family unticked: its block goes when saved. */
export const BlockRemoved: Story = {
  render: (): JSX.Element => (
    <BlockForm
      title="Design review"
      calendars={BLOCK_ON}
      blocked={modes([['mac:family', 'busy']])}
      picked={modes([])}
      close={nothing}
    />
  ),
}

/** A new block, a block that goes and one in a new mode: "Save changes". */
export const BlockChanges: Story = {
  render: (): JSX.Element => (
    <BlockForm
      title="Design review"
      calendars={BLOCK_ON}
      blocked={modes([
        ['mac:family', 'busy'],
        ['google:clients', 'busy'],
      ])}
      picked={modes([
        ['mac:family', 'details'],
        ['google:offsites', 'busy'],
      ])}
      close={nothing}
    />
  ),
}

/** More calendars than fit: the list scrolls, and the dialog keeps its height. */
export const BlockOnMany: Story = {
  render: (): JSX.Element => (
    <BlockForm
      title="Design review"
      calendars={BLOCK_ON_MANY}
      blocked={modes([['mac:gym', 'details']])}
      close={nothing}
    />
  ),
}

export const OneLineOfText: Story = {
  render: (): JSX.Element => (
    <TextPrompt title="Which office?" label="Location name" initial="Studio" close={nothing} />
  ),
}

export const ANote: Story = {
  render: (): JSX.Element => (
    <TextPrompt title="Reply with a note" label="Note to the organizer" initial="" several close={nothing} />
  ),
}

export const ImportManyEvents: Story = {
  render: (): JSX.Element => (
    <ImportForm
      file={{ name: 'team-offsite.ics', events: OFFSITE }}
      calendars={CALENDARS}
      sourceId="google:offsites"
      known={[]}
      use24Hour
      close={nothing}
    />
  ),
}

export const ImportOneEvent: Story = {
  render: (): JSX.Element => (
    <ImportForm
      file={{ name: 'demo.ics', events: OFFSITE.slice(0, 1) }}
      calendars={CALENDARS}
      sourceId="google:offsites"
      known={[]}
      use24Hour
      close={nothing}
    />
  ),
}

export const RecurringEvent: Story = {
  render: (): JSX.Element => (
    <Question
      title="Change recurring event"
      answers={[
        { label: 'All events', value: 'all' },
        { label: 'This event', value: 'this', look: 'primary' },
      ]}
      onAnswer={nothing}
    />
  ),
}

export const Remove: Story = {
  render: (): JSX.Element => (
    <Question
      title="Remove lena@studio.example from this computer?"
      answers={[{ label: 'Remove', value: true, look: 'danger' }]}
      onAnswer={nothing}
    />
  ),
}

export const ConnectToGoogle: Story = {
  render: (): JSX.Element => <GoogleForm status={{ source: 'none', clientId: '' }} save={later} close={nothing} />,
}

/** With a client saved before, the form can also remove it. */
export const ConnectToGoogleAgain: Story = {
  render: (): JSX.Element => (
    <GoogleForm
      status={{ source: 'saved', clientId: '4821-abc.apps.googleusercontent.com' }}
      save={later}
      close={nothing}
    />
  ),
}

export const GuestSuggestions: Story = {
  render: (): JSX.Element => (
    <GuestSuggestionsSetup copy={nothing} accounts={['lena@studio.example']} close={nothing} />
  ),
}

function Settings(): JSX.Element {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  // The theme is the toolbar's: picking one here changes Storybook's, as the app changes the window.
  const [theme, setTheme] = useToolbarTheme()
  return (
    <SettingsForm
      settings={{ ...settings, theme }}
      onChange={(change) => {
        if (change.theme !== undefined) setTheme(change.theme)
        setSettings((now) => ({ ...now, ...change }))
      }}
      actions={{
        testNotification: nothing,
        openNotificationSettings: nothing,
        enableGuestSuggestions: async () => 'Guest suggestions are on.',
        // As when macOS says no: the switch goes back and the form says what to do.
        setMacContactSuggestions: async () => false,
        openContactsPrivacySettings: nothing,
        // As when macOS says no.
        setRealSun: async () => false,
        openLocationPrivacySettings: nothing,
        openGoogleSetup: nothing,
        copyDebugInfo: nothing,
        checkForUpdate: async () => 'Up to date.',
      }}
      accounts={[
        { name: 'lena@studio.example', detail: 'Google, 3 calendars.', action: { label: 'Sign out', run: nothing } },
        {
          name: 'Calendars on this Mac',
          detail: 'iCloud and 1 more account, 5 calendars.',
          action: { label: 'Open macOS settings', run: nothing },
        },
        { name: 'Dutch holidays', detail: 'From a link, read-only.', action: { label: 'Remove', run: nothing } },
      ]}
      project={{ detail: '4821…apps.googleusercontent.com', action: 'Change…' }}
      version="0.2.0-260"
      onClose={nothing}
    />
  )
}

/** The switches and lists work. Click a section at the left. Turn on "Suggest guests from Contacts on this Mac" to see a refusal. */
export const AllSettings: Story = { render: (): JSX.Element => <Settings /> }
