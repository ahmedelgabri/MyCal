// The pictures that are compared, and the data in them: that of MyCal's own stories, and more.
import {
  HOLIDAYS,
  KINDS,
  LISTED,
  MOCKUP_NOW,
  STACKS,
  THREE_WEEKS,
} from '../../../src/renderer/kit/window/story-data.ts'

/** A selector, or a text after `text=` or `menu=`, or a place. */
type Target = string | [number, number]

/**
 * What is done in the window: `click`, `right`, `hover` and `down` name an element by a CSS selector, by its
 * text after `text=`, or after `menu=` for one in a menu, or by its place. `key` is a key, `type` is text to
 * type, and `menu` is what the menu bar of the app sends. `down` presses there and `drag` moves on to a
 * place; the picture shows the drag before its end.
 */
export interface Step {
  click?: Target
  right?: Target
  hover?: Target
  down?: Target
  drag?: [number, number]
  wheel?: [number, number]
  by?: number
  key?: string
  type?: string
  menu?: 'onOpenSettings' | 'onOpenCommandMenu'
  /** Where it was done, once it is. */
  x?: number
  y?: number
}

/** A part of the page: its place and what it looks like. */
export interface Box {
  ink?: [number, number, number, number]
  [look: string]: unknown
}

/** What MyCal Alpha leaves out: a button by its name, a section by its title, a part of a text. */
export interface Without {
  button: string
  section: string
  text: string
}

interface Options {
  /** The events of the window, a key of `EVENTS`. */
  data?: string
  view?: string
  settings?: Record<string, unknown>
  dark?: boolean
  size?: [number, number]
  /** Done after the start. */
  steps?: Step[]
  /** What the window has kept from before. */
  kept?: Record<string, unknown>
  /**
   * Answers that only this picture has. `{ $waits: true }` never comes, and `{ $error: 'text' }` is a request
   * that failed.
   */
  answers?: Record<string, unknown>
  without?: Without | undefined
  /** The picture shows what moves, this many milliseconds after the last step. */
  during?: number | undefined
  /** MyCal Alpha starts that motion this much later. */
  late?: number | undefined
}

/** One picture of the window. */
export interface Shot extends Required<Pick<Options, 'data' | 'dark' | 'size' | 'steps' | 'answers'>> {
  name: string
  without: Without | undefined
  during: number | undefined
  late: number | undefined
  stored: Record<string, unknown>
}

/** The stories have calendars from macOS Calendar, which MyCal Alpha leaves out: they become an iCloud account. */
const withoutMac = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('"mac:', '"icloud:lena/')) as T

const COLORS: Record<string, string> = { work: '#3b78e7', offsites: '#1e8e5a', holidays: '#7b8494' }
const [google] = LISTED.accounts

const accounts = withoutMac([
  {
    ...google,
    calendars: [
      ...google.calendars.map((calendar) => ({
        ...calendar,
        color: COLORS[calendar.id.split('/')[1] ?? ''],
        primary: calendar.title === 'Work',
        canInvite: true,
        canMove: true,
        canAddMeet: true,
      })),
      {
        id: 'google:lena/ada@client.example',
        title: 'ada@client.example',
        color: '#7b8494',
        writable: false,
        person: { saved: true },
      },
    ],
  },
  {
    id: 'icloud:lena',
    provider: 'icloud',
    email: 'lena@home.example',
    calendars: LISTED.mac.map(({ id, title, color }) => ({ id, title, color, writable: true, canInvite: true })),
  },
])

/** Events that go over days, weeks and midnight, and days with more than they have room for. */
const event = (
  title: string,
  start: string,
  end: string,
  more: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: `${title}-${start}`,
  sourceId: 'google:lena/work',
  title,
  start,
  end,
  allDay: !start.includes('T'),
  busy: true,
  recurring: false,
  editable: true,
  ...more,
})
const LONG = [
  event('Road trip', '2026-11-13', '2026-11-25'),
  event('Conference in Lisbon', '2026-11-19', '2026-11-21', { response: 'pending' }),
  event('On call', '2026-11-17T10:00:00Z', '2026-11-19T10:00:00Z', { sourceId: 'google:lena/offsites' }),
  event('Night train', '2026-11-28T21:00:00Z', '2026-11-29T06:00:00Z'),
  event('Home', '2026-11-18', '2026-11-19', { workingLocation: 'home' }),
  event('Office', '2026-11-24', '2026-11-25', { workingLocation: 'office' }),
  ...['google:lena/work', 'google:lena/offsites'].map((sourceId) =>
    event('Offsite', '2026-11-26', '2026-11-28', { sourceId, uid: 'offsite' }),
  ),
  event('No longer needed', '2026-11-27', '2026-11-28', { response: 'declined' }),
  event('Perhaps', '2026-11-25', '2026-11-26', { response: 'maybe' }),
  event('Holiday', '2026-11-23', '2026-11-24', { busy: false }),
]

/** One event for each thing the details of an event can say. */
const guest = (name: string, response: string, more = {}): Record<string, unknown> => ({
  name,
  email: `${(name.split(' ')[0] ?? '').toLowerCase()}@studio.example`,
  response,
  ...more,
})
const TOLD = [
  event('Quarterly planning with the whole product group', '2026-11-16T09:00:00Z', '2026-11-16T10:30:00Z', {
    response: 'maybe',
    recurring: true,
    location: 'Herengracht 182, 1016 BR Amsterdam, the first door on the left',
    url: 'https://www.google.com/calendar/event?eid=1',
    guestsCanModify: true,
    guests: [
      guest('Lena Visser', 'maybe', { self: true }),
      guest('Jonas Berg', 'accepted', { organizer: true }),
      guest('Ada Okafor', 'declined'),
      guest('Mika', 'pending'),
      { email: 'a.very.long.address.that.is.cut@client.example', response: 'accepted' },
      guest('Noor de Vries', 'accepted'),
    ],
    description:
      '<p>Agenda: <a href="https://docs.example/plan">the plan</a> and <b>numbers</b>.</p><ul><li>Budget</li><li>People &amp; places</li></ul><br><br><br>Also see https://studio.example/notes/2026-11.',
  }),
  event('Rooms', '2026-11-17T09:00:00Z', '2026-11-17T10:00:00Z', {
    editable: false,
    busy: false,
    location: 'Atlas, Borneo',
    rooms: [
      { name: 'Atlas', email: 'atlas@rooms.example', response: 'accepted' },
      {
        name: 'Borneo, second floor beside the kitchen and the stairs',
        email: 'borneo@rooms.example',
        response: 'declined',
      },
      { name: 'Ceres', email: 'ceres@rooms.example', response: 'pending' },
    ],
  }),
  event('Gym', '2026-11-18T09:00:00Z', '2026-11-18T10:00:00Z', {
    deletable: true,
    blockOf: { sourceId: 'mac:home', id: 'gym' },
    blockStopped: 'changed',
  }),
  event('Dentist', '2026-11-18T12:00:00Z', '2026-11-18T13:00:00Z', {
    blockOf: { sourceId: 'mac:family', id: 'dentist' },
  }),
  event('Workshop', '2026-11-19T09:00:00Z', '2026-11-19T10:00:00Z', {
    kind: 'focusTime',
    location: 'Zoom https://zoom.us/j/12345678901?pwd=x or the office',
    description: 'Passcode: 4242',
    blocks: [
      { sourceId: 'mac:home', id: 'one', mode: 'busy' },
      { sourceId: 'mac:family', id: 'two', mode: 'busy', stopped: 'changed' },
    ],
  }),
  event('Dinner', '2026-11-19T17:00:00Z', '2026-11-19T19:00:00Z', {
    sourceId: 'mac:home',
    response: 'pending',
    replyable: true,
    guests: [{ email: 'lena@home.example', response: 'pending', self: true }],
  }),
  event('Football', '2026-11-20T17:00:00Z', '2026-11-20T18:30:00Z', {
    sourceId: 'mac:family',
    response: 'accepted',
    editable: false,
  }),
  event('Retreat in the Ardennes', '2026-11-17', '2026-11-20', { pending: true }),
]

/** Emoji of one and of several characters, alone and between words. */
const EMOJI = [
  event('🎂 Birthday of Noor', '2026-11-17', '2026-11-18'),
  event('🇳🇱 Trip ✈️ home', '2026-11-18', '2026-11-21'),
  event('🎉', '2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z'),
  event('Lunch 🍕 with 👋🏽 Mika', '2026-11-17T11:00:00Z', '2026-11-17T12:30:00Z', { location: '📍 Herengracht 182' }),
  event('👨‍👩‍👧 Family dinner ❤️', '2026-11-18T17:00:00Z', '2026-11-18T19:00:00Z'),
  event('☕️ Coffee', '2026-11-19T08:00:00Z', '2026-11-19T08:30:00Z'),
  event('1️⃣ First of a long line of things to do 🚀🚀🚀', '2026-11-20T09:00:00Z', '2026-11-20T10:00:00Z', {
    description: 'Bring 🥐 and ☕️.',
  }),
]

const EVENTS: Record<string, unknown> = withoutMac({
  emoji: EMOJI,
  told: TOLD,
  weeks: THREE_WEEKS,
  kinds: KINDS.map((kind) => kind.event),
  stacks: STACKS,
  long: [...LONG, ...THREE_WEEKS],
})

/** What the main process would answer, by request name; every other request answers with nothing. */
export const answers = (events: string): Record<string, unknown> => ({
  listAccounts: { accounts, errors: [] },
  listFeeds: [{ id: 'ics:demo', title: 'Football club', color: '#1e8e5a', host: 'club.example' }],
  events: { events: EVENTS[events], errors: [] },
  syncStatus: { state: 'ok', lastSuccess: MOCKUP_NOW.getTime() - 60_000, message: '' },
  macPlace: { access: 'unsupported' },
  macCalendars: { access: 'unsupported', calendars: [] },
  heldBlocks: { count: 0, batch: '' },
  appVersion: '0.5.1',
  setAutomaticUpdates: true,
  googleClient: { source: 'built-in', clientId: '' },
  commandLine: { state: 'unavailable', dir: '' },
  takeEventToShow: null,
  takeOpenedLink: null,
  takeImportFile: null,
  checkForUpdate: null,
  readyUpdate: null,
  repeatOf: { unit: 'week', interval: 2, weekdays: [1, 3], until: '2027-02-26' },
  blocksFromAccount: { count: 0, batch: '' },
  searchContacts: [
    { email: 'jonas@studio.example', name: 'Jonas Berg' },
    { email: 'jo@client.example' },
    { email: 'johanna.de.vries.van.der.berg@studio.example', name: 'Johanna de Vries van der Berg, head of studio' },
  ],
  searchPeople: [],
  searchEvents: [],
  searchPlaces: [{ name: 'Atlas café', address: 'Weteringschans 12, Amsterdam' }, { name: 'Atlas' }],
  searchRooms: [
    { name: 'Atlas', email: 'atlas@rooms.example', free: true },
    { name: 'Atlas large, second floor', email: 'large@rooms.example', free: false },
  ],
})

export const NOW = MOCKUP_NOW.getTime()

const shot = (
  name: string,
  {
    data = 'weeks',
    view = 'timeGridWeek',
    settings: chosen = {},
    dark = false,
    size = [1280, 820],
    steps = [],
    kept = {},
    answers: own = {},
    without,
    during,
    late,
  }: Options = {},
): Shot => ({
  name,
  data,
  dark,
  size,
  steps,
  answers: own,
  without,
  during,
  late,
  stored: {
    settings: { animations: during === undefined ? 'off' : 'on', ...chosen },
    view,
    'welcome-seen': 'yes',
    'hidden-accounts': [HOLIDAYS],
    ...kept,
  },
})

const THEMES = ['classic', 'daylight', 'pebble', 'dial']

const NEW: Step = { click: '[aria-label="New event"], [title^="New event"]' }
/** A new event that repeats in its own way, with the pointer on the number of weeks. */
const CUSTOM: Step[] = [NEW, { click: '[aria-label="Repeat"]' }, { click: 'text=Custom…' }]
const NUMBER: Step[] = [...CUSTOM, { hover: '[aria-label="Repeat every"]' }]
/** What is left of a text is checked a second after the last key. */
const CHECKED: Step[] = [{ hover: [20, 20] }, { hover: [20, 30] }]
/** A field for one line is marked only while it has the caret. */
const SPELLING: Step[] = [
  NEW,
  { type: 'Lunhc with the wohle teem' },
  { click: '[aria-label="Description"]' },
  { type: 'Brnig the reciept and a freind. Seee yuo ther' },
  ...CHECKED,
]
const EDIT: Step[] = [{ right: 'text=Quarterly planning with the whole product group' }, { click: 'text=Edit…' }]

/** The accounts with one thing about them changed. */
const signedOut = { accounts: accounts.map((account) => ({ ...account, needsSignIn: true })), errors: [] }
/** An event in a file to import. */
const inFile = (title: string, start: string, end: string, more = {}): Record<string, unknown> => ({
  uid: title,
  title,
  start,
  end,
  allDay: !start.includes('T'),
  busy: true,
  guests: 0,
  ...more,
})
const FRIDAYS = {
  lines: ['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR'],
  rule: { unit: 'week', interval: 2, weekdays: [5] },
  count: 17,
  last: '2027-07-09T14:00:00Z',
  skipped: [
    '2026-12-25T15:00:00Z',
    '2027-01-08T15:00:00Z',
    '2027-01-22T15:00:00Z',
    '2027-02-05T15:00:00Z',
    '2027-02-19T15:00:00Z',
  ],
  moved: 1,
}
const ONE = [
  inFile('Friday demo with the whole studio', '2026-11-27T15:00:00Z', '2026-11-27T15:45:00Z', {
    series: FRIDAYS,
    location: 'Herengracht 182, Amsterdam',
    description:
      'Show what you made.\n\nFive minutes each.\nQuestions at the end.\nDrinks after that.\nBring a friend.',
    organizer: 'Jonas Berg',
    guests: 12,
  }),
]
const MANY = [
  inFile('Launch planning', '2026-11-20T11:00:00Z', '2026-11-20T12:00:00Z'),
  inFile('Offsite in the Ardennes', '2026-11-20', '2026-11-23'),
  inFile('Friday demo', '2026-11-27T15:00:00Z', '2026-11-27T15:45:00Z', { series: FRIDAYS }),
  inFile(
    'A lecture with a title that is far too long for one line of the list',
    '2026-12-01T18:00:00Z',
    '2026-12-01T20:00:00Z',
  ),
  inFile('Water the plants', '2026-12-02T07:00:00Z', '2026-12-02T07:10:00Z', {
    series: { lines: [], rule: null, skipped: [], moved: 0 },
  }),
  inFile('Dinner', '2026-12-03T18:00:00Z', '2026-12-03T20:00:00Z'),
  inFile('Concert', '2026-12-05T19:00:00Z', '2026-12-05T22:00:00Z'),
]
const IMPORT: Step[] = [
  { hover: 'text=lena@studio.example' },
  { click: '[aria-label="Import events into lena@studio.example"]' },
]
const HEAD: Step = { hover: 'text=lena@studio.example' }

/** What moves, so many milliseconds after the last step. In each theme, as each one moves in its own way. */
const moving = (name: string, during: number, more: Options = {}): Shot[] =>
  THEMES.map((theme) => shot(`motion-${name}-${theme}`, { during, ...more, settings: { theme, ...more.settings } }))

/** Calendars on this Mac go away on 1 January 2027, so MyCal Alpha never had them. */
const NO_MAC = {
  button: 'Calendars on this Mac',
  section: 'This Mac',
  text: ' If you also show the same calendars from this Mac, hide one copy.',
}
const BLOCK: Step[] = [{ right: [688, 384] }, { click: 'menu=Block on…' }]
const FLOW = { click: '#add-account' }
const flow = (name: string, { steps = [], ...more }: Options = {}): Shot =>
  shot(`flow-${name}`, { without: NO_MAC, steps: [FLOW, ...steps], ...more })
const GOOGLE = { click: 'text=Google, signed in from MyCal' }
const ICLOUD: Step[] = [
  { click: 'text=iCloud, with an app-specific password' },
  { click: '[data-dialog] [type=email]' },
  { type: 'lena@home.example' },
  { click: '[data-dialog] [type=password]' },
  { type: 'abcd-efgh-ijkl-mnop' },
]
const CONNECT = { click: 'text=Connect to iCloud' }
const LINK: Step[] = [
  { click: 'text=A calendar from a link' },
  { type: 'webcal://calendars.example/holidays/nl.ics' },
  { click: 'text=Check the link' },
]
const NO_CLIENT = { googleClient: { source: 'none', clientId: '' } }
const FOUND = {
  previewFeed: { title: 'Dutch holidays', events: 34, next: '2026-12-05' },
  addFeed: { id: 'ics:new', title: 'Dutch holidays', host: 'calendars.example' },
}
/** A window that has nothing yet. */
const first = (name: string, { steps = [], answers: own = {}, ...more }: Options = {}): Shot =>
  shot(`first-${name}`, {
    without: NO_MAC,
    kept: { 'welcome-seen': undefined, 'hidden-accounts': [] },
    answers: {
      listAccounts: { accounts: [], errors: [] },
      listFeeds: [],
      events: { events: [], errors: [] },
      macCalendars: { access: 'notDetermined', calendars: [] },
      ...FOUND,
      ...own,
    },
    steps: [{ hover: [4, 300] }, ...steps],
    ...more,
  })
const ADDED: Step[] = [...LINK, { click: 'text=Add calendar' }]
const ON = { click: 'text=Continue' }

const SETTINGS: Step = { menu: 'onOpenSettings' }
const tab = (name: string): Step => ({
  click: `[role=tab]:nth-of-type(${['General', 'Calendar', 'Events', 'Appearance', 'Layout', 'Notifications', 'Accounts', 'Shortcuts', 'About'].indexOf(name) + 1})`,
})
/** A section of Settings. */
const settings = (name: string, section: string, { steps = [], ...more }: Options = {}): Shot =>
  shot(`settings-${name}`, {
    without: NO_MAC,
    steps: [SETTINGS, ...(section === 'General' ? [] : [tab(section)]), ...steps],
    ...more,
  })
const COMMANDS: Step = { menu: 'onOpenCommandMenu' }
const commands = (name: string, { typed = [], ...more }: Options & { typed?: (string | Step)[] } = {}): Shot =>
  shot(`commands-${name}`, {
    steps: [COMMANDS, ...typed.map((step) => (typeof step === 'string' ? { type: step } : step))],
    ...more,
  })

export const SHOTS: Shot[] = [
  ...THEMES.flatMap((theme) =>
    [false, true].map((dark) => shot(`week-${theme}-${dark ? 'dark' : 'light'}`, { settings: { theme }, dark })),
  ),
  shot('kinds', { data: 'kinds' }),
  shot('stacks', { data: 'stacks' }),
  shot('agenda', { settings: { sidebarMode: 'agenda' } }),
  shot('agenda-daylight', { settings: { theme: 'daylight', sidebarMode: 'agenda' } }),
  shot('agenda-away', { settings: { sidebarMode: 'agenda' }, steps: [{ key: 'j' }, { key: 'j' }, { key: 'j' }] }),
  shot('agenda-waits', { settings: { sidebarMode: 'agenda' }, answers: { events: { $waits: true } } }),
  shot('left', { settings: { sidebarSide: 'left' } }),
  shot('hidden', { settings: { sidebarHidden: true } }),
  shot('narrow', { size: [640, 700] }),
  shot('zones', {
    settings: {
      zoneColumns: [
        { zone: 'America/New_York', label: 'NYC' },
        { zone: 'local', label: '' },
      ],
    },
  }),
  shot('day', { view: 'timeGridDay' }),
  // MyCal starts the weeks of its first month view on the weekday of today. Today puts them right.
  shot('month', { view: 'dayGridMonth', steps: [{ key: 't' }] }),
  shot('month-long', {
    data: 'long',
    view: 'dayGridMonth',
    dark: true,
    settings: { theme: 'daylight' },
    steps: [{ key: 't' }],
  }),
  shot('month-kinds', { data: 'kinds', view: 'dayGridMonth', steps: [{ key: 't' }] }),
  shot('month-stacks', { data: 'stacks', view: 'dayGridMonth', settings: { theme: 'dial' }, steps: [{ key: 't' }] }),
  shot('month-narrow', { data: 'long', view: 'dayGridMonth', size: [640, 700], steps: [{ key: 't' }] }),
  shot('week-long', { data: 'long' }),
  shot('week-long-pebble', { data: 'long', settings: { theme: 'pebble' } }),
  shot('week-folded-pebble', { data: 'long', settings: { theme: 'pebble', allDayCollapsed: true } }),
  shot('now-time', { settings: { theme: 'pebble' }, steps: [{ hover: [96, 341] }] }),
  shot('now-time-dark', { dark: true, steps: [{ hover: [88, 333] }] }),
  shot('week-folded', { data: 'long', settings: { allDayCollapsed: true } }),
  shot('week-emoji', { data: 'emoji' }),
  shot('week-emoji-dark', { data: 'emoji', dark: true, settings: { theme: 'pebble', sidebarMode: 'agenda' } }),
  shot('month-emoji', { data: 'emoji', view: 'dayGridMonth', steps: [{ key: 't' }] }),
  shot('details-emoji', { data: 'emoji', steps: [{ click: 'text=Lunch 🍕 with 👋🏽 Mika' }] }),
  shot('form-emoji', { data: 'emoji', steps: [{ right: 'text=Lunch 🍕 with 👋🏽 Mika' }, { click: 'text=Edit…' }] }),
  shot('year', { view: 'multiMonthYear' }),
  shot('year-short', { view: 'multiMonthYear', size: [900, 560], dark: true, settings: { theme: 'daylight' } }),
  shot('year-wide', { view: 'multiMonthYear', size: [1600, 620], settings: { theme: 'dial' } }),
  shot('view-list', { steps: [{ click: '#view' }] }),
  shot('view-list-dark', {
    dark: true,
    settings: { theme: 'daylight' },
    steps: [{ click: '#view' }, { key: 'Down' }, { key: 'Down' }],
  }),
  shot('event-menu', { steps: [{ right: [688, 384] }] }),
  shot('event-submenu', { dark: true, steps: [{ right: [688, 384] }, { hover: 'text=Change calendar' }] }),
  shot('empty-menu', { settings: { theme: 'pebble' }, steps: [{ right: [900, 700] }] }),
  shot('place-menu', { data: 'long', settings: { theme: 'dial' }, steps: [{ click: [398, 110] }] }),
  shot('calendar-menu', { steps: [{ right: 'text=Team offsites' }] }),
  shot('more', { data: 'long', view: 'dayGridMonth', steps: [{ key: 't' }, { click: [208, 546] }] }),
  shot('more-week', {
    data: 'long',
    dark: true,
    settings: { allDayCollapsed: true, theme: 'dial' },
    steps: [{ click: [252, 111] }],
  }),
  shot('details', { steps: [{ click: 'text=Launch planning' }] }),
  shot('details-guests', {
    data: 'told',
    dark: true,
    steps: [{ click: 'text=Quarterly planning with the whole product group' }, { click: 'button[aria-description]' }],
  }),
  shot('details-notes', {
    data: 'told',
    settings: { theme: 'pebble' },
    steps: [{ click: 'text=Quarterly planning with the whole product group' }],
  }),
  shot('details-rooms', { data: 'told', settings: { theme: 'daylight' }, steps: [{ click: 'text=Rooms' }] }),
  shot('details-block', { data: 'told', dark: true, settings: { theme: 'pebble' }, steps: [{ click: 'text=Gym' }] }),
  shot('details-held', { data: 'told', steps: [{ click: 'text=Dentist' }] }),
  shot('details-blocked', { data: 'told', settings: { theme: 'dial' }, steps: [{ click: [590, 290] }] }),
  shot('details-answer', { data: 'told', dark: true, settings: { theme: 'dial' }, steps: [{ click: 'text=Dinner' }] }),
  shot('details-elsewhere', { data: 'told', size: [900, 740], steps: [{ click: 'text=Football' }] }),
  shot('details-days', {
    data: 'told',
    dark: true,
    settings: { theme: 'daylight' },
    steps: [{ click: 'text=Retreat in the Ardennes' }],
  }),
  shot('form-new', { steps: [NEW] }),
  shot('form-new-dark', {
    dark: true,
    settings: { theme: 'dial' },
    steps: [NEW, { type: 'Lunch with Ada' }, { click: '[aria-label="All day"]' }],
  }),
  shot('form-edit', { data: 'told', settings: { theme: 'daylight' }, steps: EDIT }),
  shot('form-edit-dark', { data: 'told', dark: true, settings: { theme: 'pebble' }, steps: EDIT }),
  shot('form-calendars', { settings: { theme: 'daylight' }, steps: [NEW, { click: '[aria-label="Calendar"]' }] }),
  shot('form-repeats', { dark: true, steps: [NEW, { click: '[aria-label="Repeat"]' }, { key: 'Down' }] }),
  shot('form-spelling', { steps: SPELLING }),
  shot('form-spelling-title', { steps: [NEW, { type: 'Lunhc with the wohle teem' }, ...CHECKED] }),
  shot('form-spelling-dark', { dark: true, steps: SPELLING }),
  shot('form-number', { settings: { theme: 'daylight' }, steps: NUMBER }),
  shot('form-number-dark', { dark: true, steps: NUMBER }),
  shot('form-number-over', { steps: [...NUMBER, { hover: [548, 315] }] }),
  shot('form-number-over-dark', { dark: true, steps: [...NUMBER, { hover: [548, 315] }] }),
  shot('form-number-press', { steps: [...NUMBER, { hover: [548, 323] }, { down: [548, 323] }] }),
  shot('form-number-press-dark', { dark: true, steps: [...NUMBER, { hover: [548, 323] }, { down: [548, 323] }] }),
  shot('form-number-caret', { steps: [...NUMBER, { click: '[aria-label="Repeat every"]' }, { key: 'Up' }] }),
  shot('form-custom', {
    settings: { theme: 'pebble' },
    steps: [
      ...CUSTOM,
      { click: '[aria-label="Repeat unit"]' },
      { click: 'text=months' },
      { click: '[aria-label="Repeat ends"]' },
      { click: 'text=After a number of times' },
    ],
  }),
  shot('form-guests', {
    settings: { theme: 'dial' },
    steps: [NEW, { click: '[aria-label="Add a guest"]' }, { type: 'jo@' }],
  }),
  shot('form-places', {
    settings: { theme: 'daylight' },
    steps: [NEW, { click: '[aria-label="Location"]' }, { type: 'Atlas' }],
  }),
  shot('form-away', { dark: true, steps: [NEW, { click: '[aria-label="Type"]' }, { click: 'text=Focus time' }] }),
  shot('form-place', {
    steps: [NEW, { click: '[aria-label="Type"]' }, { click: 'text=Working location' }, { click: 'text=Office' }],
  }),
  shot('form-wrong', {
    data: 'told',
    size: [1000, 600],
    steps: [NEW, { click: '[aria-label="Add a guest"]' }, { type: 'robin' }, { click: 'text=Save' }],
  }),
  shot('form-leave', { settings: { theme: 'dial' }, steps: [NEW, { type: 'Lunch' }, { key: 'Escape' }] }),
  shot('block', { data: 'told', steps: [{ right: [590, 290] }, { click: 'menu=Block on…' }] }),
  shot('block-dark', {
    data: 'told',
    dark: true,
    settings: { theme: 'daylight' },
    steps: [{ right: 'text=Rooms' }, { click: 'menu=Block on…' }],
  }),
  shot('delete-series', {
    data: 'told',
    steps: [{ right: 'text=Quarterly planning with the whole product group' }, { click: 'text=Delete' }],
  }),
  shot('ask-mail', {
    data: 'told',
    dark: true,
    settings: { theme: 'pebble' },
    steps: [{ right: 'text=Quarterly planning with the whole product group' }, { click: 'text=Duplicate' }],
  }),
  shot('ask-text', {
    data: 'long',
    settings: { theme: 'dial' },
    steps: [{ click: [398, 110] }, { click: 'text=Office…' }],
  }),
  shot('ask-note', {
    data: 'told',
    dark: true,
    settings: { theme: 'daylight' },
    steps: [
      { click: 'text=Quarterly planning with the whole product group' },
      { click: '[aria-label="More"]' },
      { click: 'text=No, with a note…' },
      { click: 'text=This event' },
    ],
  }),
  shot('colors', { steps: [{ right: 'text=Team offsites' }, { click: 'text=Change color…' }] }),
  shot('colors-daylight', {
    settings: { theme: 'daylight' },
    steps: [{ right: 'text=Team offsites' }, { click: 'text=Change color…' }],
  }),
  shot('colors-pebble', {
    settings: { theme: 'pebble' },
    steps: [{ right: 'text=Team offsites' }, { click: 'text=Change color…' }],
  }),
  shot('colors-dial', {
    settings: { theme: 'dial' },
    steps: [{ right: 'text=Team offsites' }, { click: 'text=Change color…' }],
  }),
  shot('add-zone', {
    dark: true,
    settings: { theme: 'daylight' },
    steps: [{ click: '[aria-label="Add time zone"]' }, { type: 'san' }],
  }),
  shot('add-zone-light', { steps: [{ click: '[aria-label="Add time zone"]' }, { type: 'gmt+5' }] }),
  shot('account-buttons', { steps: [HEAD] }),
  shot('account-buttons-dark', { dark: true, settings: { theme: 'pebble' }, steps: [HEAD] }),
  shot('account-folded', { settings: { theme: 'daylight' }, kept: { 'collapsed-groups': ['google:lena'] } }),
  shot('calendar-color', { steps: [{ hover: 'text=Team offsites' }] }),
  shot('calendar-color-dark', { dark: true, settings: { theme: 'dial' }, steps: [{ hover: 'text=Home' }] }),
  shot('warnings', {
    answers: {
      listAccounts: {
        accounts,
        errors: [
          { sourceId: 'google:lena/offsites', message: 'Google does not answer.' },
          { sourceId: 'icloud:lena', message: 'iCloud does not answer.' },
          {
            sourceId: 'google:lena/work',
            message: 'Some events of Work could not be read, so they are not shown.',
            readWarning: true,
          },
          {
            sourceId: 'google:lena/work',
            message: 'Google did not take the change to “Launch planning”.',
            writeIssue: 7,
          },
        ],
      },
      listFeeds: [
        {
          id: 'ics:demo',
          title: 'Football club',
          color: '#1e8e5a',
          host: 'club.example',
          error: 'The link does not answer.',
        },
      ],
      syncStatus: { state: 'error', lastSuccess: MOCKUP_NOW.getTime() - 60_000, message: 'Google does not answer' },
    },
  }),
  shot('warnings-scrolled', {
    dark: true,
    settings: { showUpNext: false },
    answers: {
      listAccounts: { accounts, errors: [{ sourceId: 'icloud:lena', message: 'iCloud does not answer.' }] },
      listFeeds: [
        {
          id: 'ics:demo',
          title: 'Football club',
          color: '#1e8e5a',
          host: 'club.example',
          error: 'The link does not answer.',
        },
      ],
      syncStatus: { state: 'offline', lastSuccess: null, message: 'This Mac has no connection' },
    },
    steps: [{ hover: 'text=club.example' }],
  }),
  shot('signed-out', { answers: { listAccounts: signedOut } }),
  shot('signed-out-narrow', {
    dark: true,
    size: [760, 640],
    settings: { theme: 'daylight', sidebarHidden: true },
    answers: { listAccounts: signedOut },
  }),
  shot('update', {
    settings: { theme: 'dial' },
    answers: { readyUpdate: { version: '0.6.0', url: 'https://example.com' } },
  }),
  shot('update-dark', {
    dark: true,
    settings: { theme: 'pebble' },
    view: 'dayGridMonth',
    steps: [{ key: 't' }],
    answers: { readyUpdate: { version: '0.6.0', url: 'https://example.com' } },
  }),
  shot('icloud', {
    settings: { theme: 'daylight' },
    answers: { listAccounts: signedOut },
    steps: [{ click: '[aria-label="Reconnect lena@home.example"]' }],
  }),
  shot('person', {
    steps: [
      { click: '#person, [placeholder="Show a person\'s calendar"], [aria-label="Person\'s mail address"]' },
      { type: 'jo' },
    ],
    answers: { searchPeople: [{ email: 'jonas@studio.example', name: 'Jonas Berg' }, { email: 'jo@client.example' }] },
  }),
  shot('person-looked-up', {
    dark: true,
    answers: {
      listAccounts: {
        accounts: accounts.map((account) => ({
          ...account,
          calendars: account.calendars.map((calendar) =>
            'person' in calendar ? { ...calendar, person: { saved: false } } : calendar,
          ),
        })),
        errors: [],
      },
    },
  }),
  shot('account-remove', {
    answers: { blocksFromAccount: { count: 3, batch: 'b' } },
    steps: [HEAD, { click: '[aria-label="Remove lena@studio.example"]' }, { click: '[data-dialog] button:last-child' }],
  }),
  shot('held-blocks', {
    dark: true,
    settings: { theme: 'daylight' },
    answers: { heldBlocks: { count: 2, batch: 'b' } },
  }),
  shot('import-one', { answers: { chooseImportFile: { name: 'demo.ics', events: ONE } }, steps: IMPORT }),
  shot('import-many', {
    settings: { theme: 'daylight' },
    answers: { chooseImportFile: { name: 'studio-events.ics', events: MANY } },
    steps: IMPORT,
  }),
  shot('import-many-dark', {
    dark: true,
    settings: { theme: 'dial', use24Hour: false },
    answers: { chooseImportFile: { name: 'studio-events.ics', events: MANY.slice(0, 3) } },
    steps: [...IMPORT, { click: 'text=Import them again' }],
  }),
  shot('import-empty', { answers: { chooseImportFile: { name: 'demo.ics', events: [] } }, steps: IMPORT }),
  flow('start'),
  flow('start-dark', { dark: true, settings: { theme: 'pebble' } }),
  flow('start-plain', { settings: { theme: 'daylight', sky: false } }),
  flow('icloud', { steps: ICLOUD }),
  flow('icloud-busy', {
    dark: true,
    settings: { theme: 'dial' },
    steps: [...ICLOUD, CONNECT],
    answers: { connectICloud: { $waits: true } },
  }),
  flow('pick', {
    steps: [...ICLOUD, CONNECT, { click: 'text=Family' }],
    answers: { connectICloud: { id: 'icloud:lena', email: 'lena@home.example' } },
  }),
  flow('project', { settings: { theme: 'daylight' }, steps: [GOOGLE], answers: NO_CLIENT }),
  flow('values', { steps: [GOOGLE, { click: 'text=I have a client ID' }], answers: NO_CLIENT }),
  flow('values-wrong', {
    dark: true,
    steps: [
      GOOGLE,
      { click: 'text=I have a client ID' },
      { type: '482193.apps.googleusercontent.com' },
      { click: 'text=Save and sign in' },
    ],
    answers: NO_CLIENT,
  }),
  flow('waiting', { settings: { theme: 'dial' }, steps: [GOOGLE], answers: { addAccount: { $waits: true } } }),
  flow('refused', {
    settings: { theme: 'pebble' },
    steps: [GOOGLE],
    answers: { addAccount: { $error: 'Error 403: access_denied' } },
  }),
  flow('refused-box', {
    dark: true,
    settings: { theme: 'daylight' },
    steps: [GOOGLE],
    answers: {
      addAccount: {
        $error: 'MyCal did not get access to your calendars. Sign in again and tick the box for Calendar.',
      },
    },
  }),
  flow('link', { steps: LINK, answers: FOUND }),
  flow('link-reading', {
    dark: true,
    settings: { theme: 'pebble' },
    steps: LINK,
    answers: { previewFeed: { $waits: true } },
  }),
  flow('link-wrong', {
    settings: { theme: 'daylight' },
    steps: LINK,
    answers: {
      previewFeed: { $error: 'The link does not give a calendar. A page that asks to sign in is a common reason.' },
    },
  }),
  flow('link-color', { settings: { theme: 'dial' }, steps: [...LINK, { click: 'text=Color' }], answers: FOUND }),
  first('start'),
  first('look', { settings: { theme: 'daylight' }, steps: ADDED }),
  first('look-dark', { dark: true, settings: { theme: 'pebble' }, steps: ADDED }),
  first('settings', { steps: [...ADDED, ON] }),
  first('settings-dark', { dark: true, settings: { theme: 'dial' }, steps: [...ADDED, ON] }),
  first('tips', { settings: { theme: 'pebble' }, steps: [...ADDED, ON, ON] }),
  first('tips-dark', { dark: true, steps: [...ADDED, ON, ON] }),
  shot('settings-opened', { steps: [SETTINGS] }),
  settings('general-dark', 'General', { dark: true, settings: { theme: 'pebble' } }),
  settings('general-list', 'General', {
    settings: { theme: 'dial' },
    steps: [{ click: '[aria-label="Days in the menu"]' }],
  }),
  settings('general-command', 'General', {
    settings: { theme: 'daylight' },
    answers: { commandLine: { state: 'none', dir: '/usr/local/bin' } },
  }),
  settings('general-installed', 'General', {
    dark: true,
    answers: { commandLine: { state: 'installed', dir: '/usr/local/bin' } },
  }),
  settings('calendar', 'Calendar'),
  settings('calendar-dark', 'Calendar', { dark: true, settings: { theme: 'daylight', use24Hour: false } }),
  settings('calendar-pebble', 'Calendar', { settings: { theme: 'pebble' } }),
  settings('events', 'Events', { settings: { theme: 'dial' } }),
  settings('events-dark', 'Events', { dark: true }),
  settings('appearance', 'Appearance'),
  settings('appearance-dark', 'Appearance', { dark: true, settings: { theme: 'pebble' } }),
  settings('appearance-daylight', 'Appearance', { settings: { theme: 'daylight' } }),
  settings('appearance-dial', 'Appearance', { dark: true, settings: { theme: 'dial', appIcon: 'pebble' } }),
  settings('refused', 'Appearance', {
    settings: { theme: 'daylight' },
    steps: [{ wheel: [700, 400], by: 400 }, { click: '[name=realSun]' }],
    answers: { macPlace: { access: 'denied' } },
  }),
  settings('layout', 'Layout', { settings: { theme: 'pebble' } }),
  settings('layout-dark', 'Layout', { dark: true }),
  settings('notifications', 'Notifications', { settings: { theme: 'daylight' } }),
  settings('accounts', 'Accounts', {
    answers: { googleClient: { source: 'saved', clientId: '482193.apps.googleusercontent.com' } },
  }),
  settings('accounts-dark', 'Accounts', {
    dark: true,
    settings: { theme: 'dial' },
    answers: { googleClient: { source: 'none', clientId: '' }, listAccounts: { accounts: [], errors: [] } },
  }),
  settings('shortcuts', 'Shortcuts'),
  settings('shortcuts-dark', 'Shortcuts', {
    dark: true,
    settings: { theme: 'pebble', shortcuts: { next: '' } },
    steps: [{ click: '[name=shortcut-today]' }],
  }),
  settings('about', 'About', { settings: { theme: 'daylight' } }),
  settings('about-dark', 'About', {
    dark: true,
    settings: { theme: 'dial' },
    steps: [{ click: 'text=Copy debug info' }],
  }),
  settings('google', 'Accounts', {
    steps: [{ click: '[name=googleProject]' }],
    answers: { googleClient: { source: 'saved', clientId: '482193.apps.googleusercontent.com' } },
  }),
  settings('google-dark', 'Accounts', {
    dark: true,
    settings: { theme: 'pebble' },
    steps: [{ click: '[name=googleProject]' }, { click: 'text=Save and sign in' }],
    answers: {
      googleClient: { source: 'none', clientId: '' },
      saveGoogleClient: { $error: 'Enter both the client ID and the secret.' },
    },
  }),
  commands('empty'),
  commands('empty-dark', { dark: true, settings: { theme: 'daylight' } }),
  commands('date', { typed: ['next friday'], settings: { theme: 'pebble' } }),
  commands('settings', { typed: ['week'], settings: { theme: 'dial' } }),
  commands('people', {
    typed: ['jo'],
    dark: true,
    answers: { searchPeople: [{ email: 'jonas@studio.example', name: 'Jonas Berg' }] },
  }),
  commands('events', {
    typed: ['demo'],
    answers: {
      searchEvents: [
        event('Friday demo', '2026-11-20T15:00:00Z', '2026-11-20T15:45:00Z'),
        event('Demo day', '2026-12-01', '2026-12-02', { sourceId: 'google:lena/offsites' }),
      ],
    },
  }),
  commands('address', { typed: ['ada@studio.example'], settings: { theme: 'daylight' } }),
  commands('nothing', { typed: ['zzzz'], dark: true, settings: { theme: 'dial' } }),
  commands('step', { typed: ['theme', { key: 'Down' }, { key: 'Enter' }] }),
  commands('step-dark', { typed: ['week starts', { key: 'Enter' }], dark: true, settings: { theme: 'pebble' } }),
  shot('drag', { steps: [{ down: [690, 385] }, { drag: [566, 470] }] }),
  shot('drag-dark', { dark: true, settings: { theme: 'dial' }, steps: [{ down: [690, 385] }, { drag: [840, 330] }] }),
  shot('drag-end', { settings: { theme: 'daylight' }, steps: [{ down: [690, 412] }, { drag: [690, 470] }] }),
  shot('drag-new', { settings: { theme: 'pebble' }, steps: [{ down: [850, 600] }, { drag: [850, 690] }] }),
  shot('drag-new-dark', { dark: true, steps: [{ down: [560, 600] }, { drag: [560, 540] }] }),
  shot('drag-new-days', { steps: [{ down: [140, 125] }, { drag: [400, 125] }] }),
  shot('drag-day', { settings: { theme: 'daylight' }, steps: [{ down: [830, 110] }, { drag: [280, 110] }] }),
  shot('drag-day-in', { steps: [{ down: [690, 385] }, { drag: [830, 125] }] }),
  shot('drag-day-out', { dark: true, steps: [{ down: [830, 110] }, { drag: [560, 300] }] }),
  shot('drag-day-end', { settings: { theme: 'dial' }, steps: [{ down: [892, 110] }, { drag: [980, 110] }] }),
  shot('drag-month', {
    data: 'long',
    view: 'dayGridMonth',
    steps: [{ key: 't' }, { down: [660, 380] }, { drag: [350, 500] }],
  }),
  shot('drag-month-end', {
    data: 'long',
    view: 'dayGridMonth',
    steps: [{ key: 't' }, { down: [1028, 397] }, { drag: [500, 520] }],
  }),
  shot('drag-month-new', {
    view: 'dayGridMonth',
    settings: { theme: 'dial' },
    steps: [{ key: 't' }, { down: [240, 300] }, { drag: [540, 440] }],
  }),
  ...moving('list', 60, { steps: [{ click: '#view' }] }),
  ...moving('list-gone', 40, { steps: [{ click: '#view' }, { key: 'Escape' }] }),
  ...moving('menu', 60, { steps: [{ right: [688, 384] }] }),
  ...moving('menu-gone', 40, { steps: [{ right: [688, 384] }, { key: 'Escape' }] }),
  // MyCal Alpha draws the card a frame later, when it knows how high it is.
  ...moving('details', 60, { late: 10, steps: [{ click: [688, 384] }] }),
  ...moving('details-gone', 40, { steps: [{ click: [688, 384] }, { key: 'Escape' }] }),
  ...moving('dialog', 60, { steps: [{ menu: 'onOpenCommandMenu' }] }),
  ...moving('dialog-gone', 40, { steps: [{ menu: 'onOpenCommandMenu' }, { key: 'Escape' }] }),
  ...moving('more', 60, { data: 'long', view: 'dayGridMonth', steps: [{ key: 't' }, { click: [208, 546] }] }),
  ...moving('step', 60, { late: 10, steps: [{ key: 'k' }] }),
  ...moving('segment', 50, { steps: [{ click: 'text=Agenda' }] }),
  // These begin on the clock of the click, a frame after it in MyCal Alpha.
  ...moving('sidebar', 50, { late: 10, steps: [{ click: '#sidebar-toggle' }] }),
  ...moving('peek', 50, { late: 10, settings: { sidebarHidden: true }, steps: [{ hover: [1279, 400] }] }),
  ...moving('press', 40, { steps: [{ hover: '#today' }, { down: '#today' }] }),
  ...moving('button', 40, {
    steps: [
      { right: [688, 384] },
      { click: 'text=Delete' },
      { hover: '[data-dialog] button:last-child' },
      { down: '[data-dialog] button:last-child' },
    ],
  }),
  ...moving('check', 40, { steps: [...BLOCK, { click: '[data-dialog] .overflow-y-auto > div:last-child label' }] }),
  ...moving('uncheck', 40, {
    steps: [
      ...BLOCK,
      { click: '[data-dialog] .overflow-y-auto > div:last-child label' },
      { click: '[data-dialog] .overflow-y-auto > div:last-child label' },
    ],
  }),
  ...moving('fold', 40, { data: 'long', late: 10, steps: [{ click: '.nt-all-day-toggle' }] }),
  ...moving('switch', 40, { steps: [SETTINGS, { click: '[role=switch]' }] }),
  shot('toast', {
    steps: [
      { right: [688, 384] },
      { click: 'text=Delete' },
      { click: '[data-dialog] button:last-child' },
      { click: 'text=Don’t send' },
    ],
  }),
]
