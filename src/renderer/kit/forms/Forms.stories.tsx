import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX } from 'react'
import { expect, userEvent, within } from 'storybook/test'

import { useToolbarTheme } from '../../../../.storybook/toolbar-theme'
import type { BlockMode, CalendarChoice, CalendarEvent, ImportedEvent } from '../../../shared/types'
import { DEFAULT_SETTINGS } from '../../settings'
import { click, openList, type, withSteps } from '../overlay-story'
import type { Steps } from '../overlay-story'
import { DeleteRecurring } from './DeleteRecurring'
import { EventForm } from './EventForm'
import { Question } from './FormDialog'
import type { Answer } from './FormDialog'
import { GoogleForm } from './GoogleForm'
import { GuestSuggestionsSetup } from './GuestSuggestionsSetup'
import { ImportForm } from './ImportForm'
import { MacRemovalNotice } from './MacRemovalNotice'
import { SettingsForm } from './SettingsForm'
import { BlockForm, TextPrompt } from './SmallForms'

const meta = { title: 'Forms', parameters: { layout: 'fullscreen', a11y: { test: 'error' } } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const saved = (): Effect.Effect<void> => Effect.void

const LENA = { id: 'google:lena', name: 'lena@studio.example', from: 'Google' }
/** The same address as on Google: lists keep the two accounts apart. */
const LENA_ICLOUD = { id: 'icloud:lena', name: 'lena@studio.example', from: 'iCloud' }
const MO = { id: 'google:mo', name: 'mo@home.example', from: 'Google' }
const MAC_ICLOUD = { id: 'mac:iCloud', name: 'iCloud', from: 'This Mac' }
const ON_MY_MAC = { id: 'mac:', name: 'On My Mac', from: 'This Mac' }

const CALENDARS: CalendarChoice[] = [
  { sourceId: 'google:work', title: 'Work', account: LENA, color: '#3b78e7', specialTypes: true },
  { sourceId: 'google:offsites', title: 'Team offsites', account: LENA, color: '#1e8e5a' },
  { sourceId: 'mac:home', title: 'Home', account: MAC_ICLOUD, color: '#e0523d' },
  { sourceId: 'mac:family', title: 'Family', account: MAC_ICLOUD, color: '#8a5cd6' },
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
  { email: 'joanna.meyer@client.example', name: 'Joanna Meyer' },
  { email: 'mo@home.example', name: 'Mo Johansson' },
]

/** A new event of one of Google's special types, from the Type list at the top. */
const kindSteps =
  (kind: string, more?: Steps): Steps =>
  (root) =>
    openList(root, 'Type', kind).pipe(Effect.andThen(more?.(root) ?? Effect.void))

const MOCKUP_EVENT = { ...FIELDS, guests: ['maya@client.example', 'jonas@studio.example'] }

const on = (date: number, from: string, to: string): Pick<typeof FIELDS, 'start' | 'end'> => ({
  start: `2026-11-${String(date)}T${from}:00+01:00`,
  end: `2026-11-${String(date)}T${to}:00+01:00`,
})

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
  // Its rule is one MyCal's forms cannot show, so a calendar on this Mac cannot take it.
  {
    ...imported('e', 'Morning run', 4, 8),
    series: { lines: ['RRULE:FREQ=DAILY;BYSETPOS=1'], rule: null, skipped: [], moved: 0 },
  },
  { ...imported('f', 'Travel home', 5, 0), allDay: true, start: '2026-12-05', end: '2026-12-06' },
]

/** The dinner is on Home already. */
const ON_HOME: CalendarEvent[] = [
  {
    id: 'dinner',
    sourceId: 'mac:home',
    title: 'Dinner',
    start: '2026-12-03T19:00:00+01:00',
    end: '2026-12-03T20:00:00+01:00',
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
  },
]

const FRIDAY_DEMO: ImportedEvent = {
  uid: 'demo',
  title: 'Friday demo',
  start: '2026-11-27T16:00:00+01:00',
  end: '2026-11-27T16:45:00+01:00',
  location: 'Room 4, second floor',
  allDay: false,
  busy: true,
  guests: 0,
}

interface NewEventArgs {
  sourceId: string
  withGuest: boolean
  autoGoogleMeet: boolean
}

function NewEventForm({ sourceId, withGuest, autoGoogleMeet }: NewEventArgs): JSX.Element {
  const [guest, setGuest] = useState('')
  const [location, setLocation] = useState('')
  const rooms = [
    { name: 'Studio B', email: 'studio-b@studio.example', free: false },
    { name: 'Sunroom', email: 'sunroom@studio.example', free: true },
  ]
  return (
    <EventForm
      options={{
        title: 'New event',
        fields: { ...FIELDS, title: '', guests: withGuest ? ['maya@client.example'] : [] },
        calendars: CALENDARS,
        sourceId,
        autoGoogleMeet,
        creating: true,
      }}
      onGuestQuery={setGuest}
      guestSuggestions={PEOPLE.filter((person) =>
        `${person.name} ${person.email}`.toLowerCase().includes(guest.toLowerCase()),
      )}
      onLocationQuery={(query) => setLocation(query?.text.toLowerCase() ?? '')}
      locationSuggestions={
        location === ''
          ? []
          : [
              ...('studio b'.includes(location) ? [{ name: 'Studio B', from: 'past' as const }] : []),
              ...rooms.filter((room) => room.name.toLowerCase().includes(location)),
            ]
      }
      close={nothing}
    />
  )
}

const NEW_EVENT = { sourceId: 'google:work', withGuest: false, autoGoogleMeet: DEFAULT_SETTINGS.autoGoogleMeet }

/** Type “Studio” to compare entering a location with requesting a room. */
export const NewEvent: StoryObj<NewEventArgs> = {
  args: NEW_EVENT,
  argTypes: {
    sourceId: {
      name: 'Calendar',
      options: CALENDARS.map((calendar) => calendar.sourceId),
      control: {
        type: 'select',
        labels: Object.fromEntries(CALENDARS.map((calendar) => [calendar.sourceId, calendar.title])),
      },
    },
    withGuest: { name: 'Start with a guest', control: 'boolean' },
    autoGoogleMeet: { name: 'Automatically add Google Meet', control: 'boolean' },
  },
  // Calendar and guests seed the form's local state. The Meet preference can change in place.
  render: (args): JSX.Element => <NewEventForm key={`${args.sourceId}:${args.withGuest}`} {...args} />,
}

/** A new event with every field: the type, free or busy, and the description are always there. */
export const NewEventEveryField: StoryObj<NewEventArgs> = {
  ...NewEvent,
  args: { ...NEW_EVENT, withGuest: true },
}

/** Pick contacts with Enter and Tab. A manual Meet choice survives the second invitation. */
export const InviteTwoGuests: Story = {
  render: (): JSX.Element => <NewEventForm {...NEW_EVENT} />,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const dialog = within(await within(root).findByRole('dialog', { name: 'New event' }))
      const guest = dialog.getByRole('combobox', { name: 'Add a guest' })
      const meet = dialog.getByRole('switch', { name: 'Google Meet' })
      await expect(meet).not.toBeChecked()
      await userEvent.type(guest, 'jon{Enter}')
      await expect(dialog.getByRole('button', { name: 'Remove jonas@studio.example' })).toBeVisible()
      await expect(meet).toBeChecked()
      await userEvent.click(meet)
      await userEvent.type(guest, 'joa{Tab}')
      await expect(dialog.getByRole('button', { name: 'Remove joanna.meyer@client.example' })).toBeVisible()
      await expect(guest).toHaveFocus()
      await expect(meet).not.toBeChecked()
      await userEvent.tab()
      await expect(guest).not.toHaveFocus()
    }),
  ),
}

/** The list of calendars open: each calendar with its color, under its account. */
export const EditEventWithAListOpen: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{ title: 'Edit event', fields: MOCKUP_EVENT, calendars: CALENDARS, sourceId: 'google:work' }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
  ...withSteps((root) => openList(root, 'Calendar')),
}

/** A repeat of its own: every 2 weeks on Monday and Wednesday, until a date. */
export const RepeatOfYourOwn: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        title: 'Edit event',
        fields: { ...FIELDS, ...on(23, '14:00', '15:00'), location: 'Room 4, second floor' },
        sourceId: 'google:work',
        repeat: { unit: 'week', interval: 2, weekdays: [1, 3], until: '2027-02-26' },
      }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
}

/** An end count shares the row with the list; neither repeat row should need sideways scrolling. */
export const RepeatByCount: Story = {
  ...RepeatOfYourOwn,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const page = within(root)
      await userEvent.click(await page.findByRole('combobox', { name: 'Repeat ends' }))
      const ends = await page.findByRole('listbox', { name: 'Repeat ends' })
      await userEvent.click(within(ends).getByRole('option', { name: 'After a number of times' }))
      const count = await page.findByRole('spinbutton', { name: 'Number of times' })
      await userEvent.clear(count)
      await userEvent.type(count, '5')
      await expect(page.getByText(/, 5 times\.$/u)).toBeVisible()
      const form = count.closest('form')
      await expect(form).toHaveProperty('scrollWidth', form?.clientWidth)
    }),
  ),
}

const SPECIAL = { calendars: CALENDARS, sourceId: 'google:work', creating: true, title: 'New event' }

export const OutOfOffice: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{ ...SPECIAL, fields: { ...FIELDS, ...on(26, '09:00', '17:30'), title: 'Out of office' } }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
  ...withSteps(kindSteps('Out of office')),
}

/** With Decline set to Nothing, the message row goes away. */
export const FocusTime: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{ ...SPECIAL, fields: { ...FIELDS, ...on(25, '09:00', '11:00'), title: 'Focus time' } }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
  ...withSteps(kindSteps('Focus time', (root) => openList(root, 'Decline', 'Nothing'))),
}

/** No title and no description: the event is named after its place. */
export const WorkingLocation: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        ...SPECIAL,
        fields: { ...FIELDS, title: '', allDay: true, start: '2026-11-27', end: '2026-11-28' },
      }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
  ...withSteps(
    kindSteps('Working location', (root) =>
      click(root, '[role="radio"]', 'Office').pipe(Effect.andThen(type(root, 'Place name', 'Studio, Keizersgracht'))),
    ),
  ),
}

/** Saved with the end before the start and a guest that is no address: each message under its field, both at once. */
export const FieldIsWrong: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        title: 'Edit event',
        fields: { ...FIELDS, ...on(24, '15:00', '14:00'), guests: ['maya@client.example'] },
        calendars: CALENDARS,
        sourceId: 'google:work',
      }}
      guestSuggestions={[]}
      close={nothing}
    />
  ),
  ...withSteps((root) => type(root, 'Add a guest', 'jonas@studio').pipe(Effect.andThen(click(root, 'button', 'Save')))),
}

/** While a guest's name is typed, show matching contacts. */
export const GuestWhileTyping: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{ title: 'Edit event', fields: FIELDS, calendars: CALENDARS, sourceId: 'google:work' }}
      guestSuggestions={PEOPLE}
      close={nothing}
    />
  ),
  ...withSteps((root) =>
    type(root, 'Add a guest', 'jo').pipe(
      Effect.andThen(
        Effect.sync(() => {
          // The list drops down only while the field has the focus.
          root.querySelector<HTMLInputElement>('input[aria-label="Add a guest"]')?.focus()
        }),
      ),
    ),
  ),
}

/** An existing event with guests. Change something and press Escape to see the question. */
export const EditEvent: Story = {
  render: (): JSX.Element => (
    <EventForm
      options={{
        title: 'Edit event',
        fields: {
          ...FIELDS,
          location: 'Keizersgracht 566, Amsterdam',
          guests: ['maya@client.example'],
          rooms: [{ email: 'room4@resource.calendar.google.com', name: 'Room 4, second floor' }],
        },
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

const BLOCK_FIELDS = { ...FIELDS, location: 'Room 4', description: 'Bring the draft' }

/** Where "Design review", on Work, can be blocked: as in the mockup. */
const BLOCK_ON: CalendarChoice[] = [
  { sourceId: 'google:offsites', title: 'Team offsites', account: LENA, color: '#1e8e5a' },
  { sourceId: 'google:clients', title: 'Clients', account: LENA, color: '#d9822b' },
  { sourceId: 'mac:home', title: 'Home', account: MAC_ICLOUD, color: '#e0523d' },
  { sourceId: 'mac:family', title: 'Family', account: MAC_ICLOUD, color: '#8e5bd0' },
]

const BLOCK_ON_MANY: CalendarChoice[] = [
  ...BLOCK_ON,
  { sourceId: 'google:launch', title: 'Launch', account: LENA, color: '#3b78e7' },
  { sourceId: 'google:hiring', title: 'Hiring', account: LENA, color: '#c2569a' },
  { sourceId: 'google:mo', title: 'Mo', account: MO, color: '#0f9d9a' },
  { sourceId: 'google:trips', title: 'Trips', account: MO, color: '#b08a00' },
  { sourceId: 'google:school', title: 'School', account: MO, color: '#5b6ee1' },
  { sourceId: 'icloud:lena/studio', title: 'Studio', account: LENA_ICLOUD, color: '#d14b8f' },
  { sourceId: 'mac:gym', title: 'Gym', account: MAC_ICLOUD, color: '#34a853' },
  { sourceId: 'mac:books', title: 'Book club', account: MAC_ICLOUD, color: '#a0522d' },
  { sourceId: 'mac:local', title: 'Errands', account: ON_MY_MAC, color: '#8e8e93' },
  { sourceId: 'mac:garden', title: 'Garden', account: ON_MY_MAC, color: '#6b8e23' },
]

const modes = (entries: [string, BlockMode][]): ReadonlyMap<string, BlockMode> => new Map(entries)

/** Nothing checked yet: the button waits for a pick. */
export const BlockNothingPicked: Story = {
  render: (): JSX.Element => (
    <BlockForm fields={BLOCK_FIELDS} use24Hour calendars={BLOCK_ON} blocked={modes([])} close={nothing} />
  ),
}

/** Two new blocks, one of them with the details, and Family blocked already: "Block on 2 calendars". */
export const BlockOnTwo: Story = {
  render: (): JSX.Element => (
    <BlockForm
      fields={BLOCK_FIELDS}
      use24Hour
      calendars={BLOCK_ON}
      blocked={modes([['mac:family', 'busy']])}
      picked={modes([
        ['google:offsites', 'details'],
        ['mac:home', 'busy'],
        ['mac:family', 'busy'],
      ])}
      close={nothing}
    />
  ),
}

/** Family holds a block already: it starts checked, with its mode. */
export const BlockedAlready: Story = {
  render: (): JSX.Element => (
    <BlockForm
      fields={BLOCK_FIELDS}
      use24Hour
      calendars={BLOCK_ON}
      blocked={modes([['mac:family', 'busy']])}
      close={nothing}
    />
  ),
}

/** Family unticked: its block goes when saved. */
export const BlockRemoved: Story = {
  render: (): JSX.Element => (
    <BlockForm
      fields={BLOCK_FIELDS}
      use24Hour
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
      fields={BLOCK_FIELDS}
      use24Hour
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
      fields={BLOCK_FIELDS}
      use24Hour
      calendars={BLOCK_ON_MANY}
      blocked={modes([['mac:gym', 'details']])}
      close={nothing}
    />
  ),
}

export const OneLineOfText: Story = {
  render: (): JSX.Element => <TextPrompt title="Which office?" label="Location name" initial="" close={nothing} />,
}

export const ANote: Story = {
  render: (): JSX.Element => (
    <TextPrompt
      title="Reply with a note"
      label="Note to the organizer"
      initial="I can join from 14:15, I am in the train before that."
      several
      close={nothing}
    />
  ),
}

export const ZoneName: Story = {
  render: (): JSX.Element => (
    <TextPrompt title="Name for Europe/Amsterdam" label="Name" initial="Home" close={nothing} />
  ),
}

/** Six events: one is there already, and one repeats in a way a calendar on this Mac cannot take. */
export const ImportManyEvents: Story = {
  render: (): JSX.Element => (
    <ImportForm
      file={{ name: 'team-offsite.ics', events: OFFSITE }}
      calendars={CALENDARS}
      sourceId="mac:home"
      known={ON_HOME}
      use24Hour
      close={nothing}
    />
  ),
}

export const ImportOneEvent: Story = {
  render: (): JSX.Element => (
    <ImportForm
      file={{ name: 'demo.ics', events: [FRIDAY_DEMO] }}
      calendars={CALENDARS}
      sourceId="google:offsites"
      known={[]}
      use24Hour
      close={nothing}
    />
  ),
}

/** Once a day at start, and from the account flow, for a user who shows calendars from this Mac. */
export const MacCalendarsGoingAway: Story = {
  render: (): JSX.Element => <MacRemovalNotice onAnswer={nothing} />,
}

/** A question as the app asks it, with Cancel before the answers. */
const question = (title: string, answers: Answer<unknown>[], description?: string): Story => ({
  render: (): JSX.Element => <Question title={title} description={description} answers={answers} onAnswer={nothing} />,
})

export const RecurringEvent = question('Change recurring event', [
  { label: 'All events', value: 'all' },
  { label: 'This event', value: 'this', look: 'primary' },
])

/** Many blocks would be deleted at once: nothing is deleted until the user answers. Keep is the main answer. */
export const ManyBlockDeletes = question(
  'MyCal wants to delete 12 blocks',
  [
    { label: 'Delete them', value: 'delete', look: 'danger' },
    { label: 'Keep them', value: 'keep', look: 'primary' },
  ],
  'Their events were cancelled or declined. Kept blocks become plain events and no longer follow anything.',
)

/** Removing an account that has blocks made from its events, on other calendars. */
export const BlocksOfARemovedAccount = question(
  'Delete the blocks made from this account’s events?',
  [
    { label: 'Delete them', value: 'delete', look: 'danger' },
    { label: 'Keep them', value: 'keep', look: 'primary' },
  ],
  'At least 3 blocks on other calendars were made from events of lena@studio.example. Kept blocks stay on their calendars.',
)

/** Deleting a repeating event: the question names it, and one red button deletes what is ticked. */
export const DeleteRecurringEvent: Story = {
  render: (): JSX.Element => <DeleteRecurring title="Design review" onAnswer={nothing} />,
}

export const EmailTheGuests = question(
  'Email the guests about this change?',
  [
    { label: 'Don’t send', value: false },
    { label: 'Send', value: true, look: 'primary' },
  ],
  'Google sends the mail.',
)

export const Discard = question('Discard your changes?', [{ label: 'Discard', value: true, look: 'danger' }])

export const Remove = question(
  'Remove lena@studio.example from this computer?',
  [{ label: 'Remove', value: true, look: 'danger' }],
  'Its events stay at Google.',
)

export const ConnectToGoogle: Story = {
  render: (): JSX.Element => <GoogleForm status={{ source: 'none', clientId: '' }} save={saved} close={nothing} />,
}

/** With a client saved before, the form can also remove it. */
export const ConnectToGoogleAgain: Story = {
  render: (): JSX.Element => (
    <GoogleForm
      status={{ source: 'saved', clientId: '4821-abc.apps.googleusercontent.com' }}
      save={saved}
      close={nothing}
    />
  ),
}

export const GuestSuggestions: Story = {
  render: (): JSX.Element => (
    <GuestSuggestionsSetup copy={() => Effect.void} accounts={['lena@studio.example']} close={nothing} />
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
        enableGuestSuggestions: Effect.succeed('Guest suggestions are on.'),
        enableWorkspaceRooms: Effect.succeed('MyCal asks your Workspace for its rooms.'),
        // As when macOS says no: the switch goes back and the form says what to do.
        setMacContactSuggestions: (enabled) => Effect.succeed(enabled),
        openContactsPrivacySettings: nothing,
        // As when macOS says no.
        setRealSun: (enabled) => Effect.succeed(enabled),
        openLocationPrivacySettings: nothing,
        openGoogleSetup: nothing,
        copyDebugInfo: Effect.void,
        checkForUpdate: Effect.succeed('Up to date.'),
        installCommandLine: Effect.succeed({ state: 'installed', dir: '/usr/local/bin' }),
        removeCommandLine: Effect.succeed({ state: 'none', dir: '/usr/local/bin' }),
      }}
      google
      commandLine={{ state: 'none', dir: '/usr/local/bin' }}
      accounts={[
        {
          id: 'google:lena',
          name: 'lena@studio.example',
          detail: 'Google, 3 calendars.',
          action: { label: 'Sign out', run: nothing },
        },
        {
          id: 'mac',
          name: 'Calendars on this Mac',
          detail: 'iCloud and 1 more account, 5 calendars.',
          action: { label: 'Open macOS settings', run: nothing },
        },
        {
          id: 'ics:dutch',
          name: 'Dutch holidays',
          detail: 'From a link, read-only.',
          action: { label: 'Remove', run: nothing },
        },
      ]}
      project={{ detail: '4821…apps.googleusercontent.com', action: 'Change…' }}
      version="0.2.0-260"
      onClose={nothing}
    />
  )
}

/** The switches and lists work. Click a section at the left. Turn on "Suggest guests from Contacts on this Mac" to see a refusal. */
export const AllSettings: Story = { render: (): JSX.Element => <Settings /> }
