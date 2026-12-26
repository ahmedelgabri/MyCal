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

const EVENTS = withoutMac({ weeks: THREE_WEEKS, kinds: KINDS.map(({ event }) => event), stacks: STACKS })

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
 * element by a CSS selector, or by its text after `text=`; `key` is a key, `type` is text to type.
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
  shot('month', { view: 'dayGridMonth' }),
  shot('year', { view: 'multiMonthYear' }),
  shot('details', { steps: [{ click: 'text=Launch planning' }] }),
]
