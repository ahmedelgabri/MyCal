import { HOLIDAYS, KINDS, LISTED, MOCKUP_NOW, STACKS, THREE_WEEKS } from '../../../src/renderer/kit/window/story-data.ts'

/** The stories have calendars from macOS Calendar, which MyCal Rune leaves out: they become an iCloud account. */
const withoutMac = (value) => JSON.parse(JSON.stringify(value).replaceAll('"mac:', '"icloud:lena/'))

const COLORS = { work: '#3b78e7', offsites: '#1e8e5a', holidays: '#7b8494' }
const [google] = LISTED.accounts

const accounts = withoutMac([
  {
    ...google,
    calendars: [
      ...google.calendars.map((calendar) => ({
        ...calendar,
        color: COLORS[calendar.id.split('/')[1]],
        primary: calendar.title === 'Work',
        canInvite: true,
        canMove: true,
        canAddMeet: true,
      })),
      { id: 'google:lena/ada@client.example', title: 'ada@client.example', color: '#7b8494', writable: false, person: { saved: true } },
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
const event = (title, start, end, more = {}) => ({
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
  ...['google:lena/work', 'google:lena/offsites'].map((sourceId) => event('Offsite', '2026-11-26', '2026-11-28', { sourceId, uid: 'offsite' })),
  event('No longer needed', '2026-11-27', '2026-11-28', { response: 'declined' }),
  event('Perhaps', '2026-11-25', '2026-11-26', { response: 'maybe' }),
  event('Holiday', '2026-11-23', '2026-11-24', { busy: false }),
]

/** One event for each thing the details of an event can say. */
const guest = (name, response, more = {}) => ({ name, email: `${name.split(' ')[0].toLowerCase()}@studio.example`, response, ...more })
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
      { name: 'Borneo, second floor beside the kitchen and the stairs', email: 'borneo@rooms.example', response: 'declined' },
      { name: 'Ceres', email: 'ceres@rooms.example', response: 'pending' },
    ],
  }),
  event('Gym', '2026-11-18T09:00:00Z', '2026-11-18T10:00:00Z', {
    deletable: true,
    blockOf: { sourceId: 'mac:home', id: 'gym' },
    blockStopped: 'changed',
  }),
  event('Dentist', '2026-11-18T12:00:00Z', '2026-11-18T13:00:00Z', { blockOf: { sourceId: 'mac:family', id: 'dentist' } }),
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
  event('Football', '2026-11-20T17:00:00Z', '2026-11-20T18:30:00Z', { sourceId: 'mac:family', response: 'accepted', editable: false }),
  event('Retreat in the Ardennes', '2026-11-17', '2026-11-20', { pending: true }),
]

const EVENTS = withoutMac({ told: TOLD,  weeks: THREE_WEEKS, kinds: KINDS.map(({ event }) => event), stacks: STACKS, long: [...LONG, ...THREE_WEEKS] })

/** What the main process would answer, by request name; every other request answers with nothing. */
export const answers = (events) => ({
  listAccounts: { accounts, errors: [] },
  listFeeds: [{ id: 'ics:demo', title: 'Football club', color: '#1e8e5a', host: 'club.example' }],
  events: { events: EVENTS[events], errors: [] },
  syncStatus: { state: 'ok', lastSuccess: MOCKUP_NOW.getTime() - 60_000, message: '' },
  macPlace: { access: 'unsupported' },
  macCalendars: { access: 'unsupported', calendars: [] },
  heldBlocks: { count: 0, batch: '' },
  appVersion: '0.5.1',
  googleClient: { source: 'built-in', clientId: '' },
  commandLine: { installed: false, path: '', onPath: false },
  takeEventToShow: null,
  takeOpenedLink: null,
  takeImportFile: null,
  checkForUpdate: null,
  readyUpdate: null,
  repeatOf: null,
  blocksFromAccount: { count: 0, batch: '' },
  searchContacts: [],
  searchPeople: [],
  searchEvents: [],
  searchPlaces: [],
  searchRooms: [],
})

export const NOW = MOCKUP_NOW.getTime()
export const ZONE = process.env.TZ

/**
 * One picture of the window each. `steps` are done after the start: `click`, `right` and `hover` name an
 * element by a CSS selector, by its text after `text=`, or by its place; `key` is a key, `type` is text to type.
 */
const shot = (name, { data = 'weeks', view = 'timeGridWeek', settings = {}, dark = false, size = [1280, 820], steps = [] } = {}) => ({
  name,
  data,
  dark,
  size,
  steps,
  stored: {
    settings: { animations: 'off', ...settings },
    view,
    'welcome-seen': 'yes',
    'hidden-accounts': [HOLIDAYS],
  },
})

const THEMES = ['classic', 'daylight', 'pebble', 'dial']

export const SHOTS = [
  ...THEMES.flatMap((theme) =>
    [false, true].map((dark) => shot(`week-${theme}-${dark ? 'dark' : 'light'}`, { settings: { theme }, dark })),
  ),
  shot('kinds', { data: 'kinds' }),
  shot('stacks', { data: 'stacks' }),
  shot('agenda', { settings: { sidebarMode: 'agenda' } }),
  shot('left', { settings: { sidebarSide: 'left' } }),
  shot('hidden', { settings: { sidebarHidden: true } }),
  shot('narrow', { size: [640, 700] }),
  shot('zones', {
    settings: { zoneColumns: [{ zone: 'America/New_York', label: 'NYC' }, { zone: 'local', label: '' }] },
  }),
  shot('day', { view: 'timeGridDay' }),
  // MyCal starts the weeks of its first month view on the weekday of today. Today puts them right.
  shot('month', { view: 'dayGridMonth', steps: [{ key: 't' }] }),
  shot('month-long', { data: 'long', view: 'dayGridMonth', dark: true, settings: { theme: 'daylight' }, steps: [{ key: 't' }] }),
  shot('month-kinds', { data: 'kinds', view: 'dayGridMonth', steps: [{ key: 't' }] }),
  shot('month-stacks', { data: 'stacks', view: 'dayGridMonth', settings: { theme: 'dial' }, steps: [{ key: 't' }] }),
  shot('month-narrow', { data: 'long', view: 'dayGridMonth', size: [640, 700], steps: [{ key: 't' }] }),
  shot('week-long', { data: 'long' }),
  shot('week-folded', { data: 'long', settings: { allDayCollapsed: true } }),
  shot('year', { view: 'multiMonthYear' }),
  shot('year-short', { view: 'multiMonthYear', size: [900, 560], dark: true, settings: { theme: 'daylight' } }),
  shot('year-wide', { view: 'multiMonthYear', size: [1600, 620], settings: { theme: 'dial' } }),
  shot('view-list', { steps: [{ click: '#view' }] }),
  shot('view-list-dark', { dark: true, settings: { theme: 'daylight' }, steps: [{ click: '#view' }, { key: 'Down' }, { key: 'Down' }] }),
  shot('event-menu', { steps: [{ right: [688, 384] }] }),
  shot('event-submenu', { dark: true, steps: [{ right: [688, 384] }, { hover: 'text=Change calendar' }] }),
  shot('empty-menu', { settings: { theme: 'pebble' }, steps: [{ right: [900, 700] }] }),
  shot('place-menu', { data: 'long', settings: { theme: 'dial' }, steps: [{ click: [398, 110] }] }),
  shot('calendar-menu', { steps: [{ right: 'text=Team offsites' }] }),
  shot('more', { data: 'long', view: 'dayGridMonth', steps: [{ key: 't' }, { click: [208, 546] }] }),
  shot('more-week', { data: 'long', dark: true, settings: { allDayCollapsed: true, theme: 'dial' }, steps: [{ click: [252, 111] }] }),
  shot('details', { steps: [{ click: 'text=Launch planning' }] }),
  shot('details-guests', { data: 'told', dark: true, steps: [{ click: 'text=Quarterly planning with the whole product group' }, { click: 'button[aria-description]' }] }),
  shot('details-notes', { data: 'told', settings: { theme: 'pebble' }, steps: [{ click: 'text=Quarterly planning with the whole product group' }] }),
  shot('details-rooms', { data: 'told', settings: { theme: 'daylight' }, steps: [{ click: 'text=Rooms' }] }),
  shot('details-block', { data: 'told', dark: true, settings: { theme: 'pebble' }, steps: [{ click: 'text=Gym' }] }),
  shot('details-held', { data: 'told', steps: [{ click: 'text=Dentist' }] }),
  shot('details-blocked', { data: 'told', settings: { theme: 'dial' }, steps: [{ click: [590, 290] }] }),
  shot('details-answer', { data: 'told', dark: true, settings: { theme: 'dial' }, steps: [{ click: 'text=Dinner' }] }),
  shot('details-elsewhere', { data: 'told', size: [900, 740], steps: [{ click: 'text=Football' }] }),
  shot('details-days', { data: 'told', dark: true, settings: { theme: 'daylight' }, steps: [{ click: 'text=Retreat in the Ardennes' }] }),
]
