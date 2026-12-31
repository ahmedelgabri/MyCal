import type { CalendarEvent, Guest } from '../../../shared/types'

/**
 * The calendars and events of the design mockup: Lena's week of 16 November 2026, seen on Friday the
 * 20th at 11:18. Stories that draw the calendar stop the clock there, so the same events are past each time.
 */
export const MOCKUP_NOW = new Date(2026, 10, 20, 11, 18)

export const UPDATE = { version: '0.4.1', url: 'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.4.1' }

/** The start of the 30-minute window for Launch planning in the interactive previews. */
export const UP_NEXT_NOW = new Date(2026, 10, 20, 11, 30)

const BLUE = '#3b78e7'
const GREEN = '#1e8e5a'
const RED = '#e0523d'
const VIOLET = '#8a5cd6'
const AMBER = '#d99a1c'
const GREY = '#7b8494'

const WORK = 'google:lena/work'
const OFFSITES = 'google:lena/offsites'
export const HOLIDAYS = 'google:lena/holidays'
const HOME = 'icloud:lena/home'
const FAMILY = 'icloud:lena/family'

export const COLORS: Record<string, string> = {
  [WORK]: BLUE,
  [OFFSITES]: GREEN,
  [HOLIDAYS]: GREY,
  [HOME]: RED,
  [FAMILY]: VIOLET,
}

/** The sidebar's calendars: one Google account and one iCloud account. */
export const LISTED = {
  accounts: [
    {
      id: 'google:lena',
      provider: 'google' as const,
      email: 'lena@studio.example',
      calendars: [
        { id: WORK, title: 'Work', writable: true },
        { id: OFFSITES, title: 'Team offsites', writable: true },
        { id: HOLIDAYS, title: 'Holidays in the Netherlands', writable: false },
      ],
    },
    {
      id: 'icloud:lena',
      provider: 'icloud' as const,
      email: 'lena@example.test',
      calendars: [
        { id: HOME, title: 'Home', color: RED, writable: true },
        { id: FAMILY, title: 'Family', color: VIOLET, writable: true },
      ],
    },
  ],
  feeds: [],
}

/** A calendar's color by the event's own color, as Google lets an event have one. */
const SOURCE_OF: Record<string, string> = { [BLUE]: WORK, [GREEN]: OFFSITES, [RED]: HOME, [VIOLET]: FAMILY }

const dayText = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** A time in the mockup's November, in this Mac's time zone: `hour` 9.5 is 09:30. */
const at = (day: number, hour: number, month = 10): string =>
  new Date(2026, month, day, Math.floor(hour), Math.round((hour % 1) * 60)).toISOString()

interface Sketch {
  day: number
  from: number
  to: number
  title: string
  color: string
  month?: number
  more?: Partial<CalendarEvent>
}

/** An event from a line of the mockup: the day of the month, the hours, its title and its color. */
function timed({ day, from, to, title, color, month, more = {} }: Sketch): CalendarEvent {
  const sourceId = SOURCE_OF[color] ?? WORK
  return {
    id: `${title}-${String(month ?? 10)}-${String(day)}-${String(from)}-${sourceId}`,
    sourceId,
    title,
    start: at(day, from, month),
    end: at(day, to, month),
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
    ...(sourceId === WORK && color !== BLUE ? { color } : {}),
    ...more,
  }
}

/** An event of whole days, from the day of the month for `length` days. */
function allDay(
  day: number,
  length: number,
  title: string,
  color: string,
  more: Partial<CalendarEvent> = {},
): CalendarEvent {
  const sourceId = SOURCE_OF[color] ?? WORK
  return {
    id: `${title}-${String(day)}-${sourceId}`,
    sourceId,
    title,
    start: dayText(new Date(2026, 10, day)),
    end: dayText(new Date(2026, 10, day + length)),
    allDay: true,
    busy: true,
    recurring: false,
    editable: true,
    ...(sourceId === WORK && color !== BLUE ? { color } : {}),
    ...more,
  }
}

const free = { busy: false }

const GUESTS: Guest[] = [
  { email: 'maya@client.example', name: 'Maya Okafor', response: 'accepted', organizer: true },
  { email: 'lena@studio.example', name: 'Lena Kovač', response: 'accepted', self: true },
  { email: 'jonas@studio.example', name: 'Jonas Sørensen', response: 'pending' },
]

/** The event whose details are open in the window. */
export const LAUNCH = timed({
  day: 20,
  from: 12,
  to: 13,
  title: 'Launch planning',
  color: BLUE,
  more: {
    response: 'accepted',
    guests: GUESTS,
    location: 'teams.microsoft.com/meet/312845096271?p=Xa7bQ3',
    videoUrl: 'https://teams.microsoft.com/meet/312845096271?p=Xa7bQ3',
    description: 'Go over the launch checklist and who owns each step.',
  },
})

const STANDUP = { from: 9.5, to: 10, title: 'Standup', color: BLUE }

/** The week in the window: Monday 16 to Sunday 22 November. */
export const WEEK: CalendarEvent[] = [
  ...[16, 17, 18, 19, 20].map((day) => timed({ day, ...STANDUP })),
  timed({ day: 16, from: 11, to: 12.5, title: 'Roadmap review', color: GREEN }),
  timed({ day: 16, from: 14, to: 15, title: 'Dentist', color: RED }),
  timed({ day: 17, from: 10.5, to: 12, title: 'Deep work', color: GREY, more: free }),
  timed({ day: 17, from: 13, to: 14, title: 'Lunch with Jonas', color: VIOLET }),
  timed({ day: 17, from: 15.5, to: 17, title: 'Design critique', color: BLUE }),
  timed({ day: 18, from: 12, to: 13, title: 'Lunch', color: AMBER, more: free }),
  timed({ day: 18, from: 14, to: 15, title: 'FedEx pickup', color: RED }),
  timed({ day: 18, from: 16, to: 17.5, title: 'Mentoring', color: GREEN }),
  timed({ day: 19, from: 10, to: 11.5, title: 'Quarter planning', color: GREEN }),
  timed({ day: 19, from: 13.5, to: 14.5, title: 'One to one', color: BLUE }),
  timed({ day: 19, from: 17, to: 18, title: 'Daycare pickup', color: VIOLET }),
  LAUNCH,
  timed({ day: 20, from: 14, to: 15, title: 'Portfolio prep', color: GREY, more: free }),
  timed({ day: 20, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  timed({ day: 21, from: 10, to: 12, title: 'Farmers market', color: RED }),
  timed({ day: 22, from: 11, to: 13, title: 'Brunch at Nora’s', color: VIOLET }),
  allDay(19, 1, 'Put the trash out', AMBER),
  allDay(21, 1, 'Mo’s birthday', VIOLET),
]

/** The site opens on WEEK, but visitors can step back or forward without reaching an empty grid. */
export const THREE_WEEKS: CalendarEvent[] = [
  ...[9, 10, 11, 12, 13, 23, 24, 25, 26, 27].map((day) => timed({ day, ...STANDUP })),
  timed({ day: 9, from: 11, to: 12, title: 'Project kickoff', color: GREEN }),
  timed({ day: 9, from: 15, to: 16.5, title: 'Sketching', color: GREY, more: free }),
  timed({ day: 10, from: 12, to: 13, title: 'Lunch with Maya', color: VIOLET }),
  timed({ day: 10, from: 15, to: 16, title: 'User interviews', color: BLUE }),
  timed({ day: 11, from: 10.5, to: 12, title: 'Prototype review', color: GREEN }),
  timed({ day: 11, from: 16, to: 17, title: 'Bike repair', color: RED }),
  timed({ day: 12, from: 13.5, to: 14.5, title: 'One to one', color: BLUE }),
  timed({ day: 12, from: 17, to: 18, title: 'Daycare pickup', color: VIOLET }),
  timed({ day: 13, from: 12, to: 13, title: 'Team lunch', color: GREEN }),
  timed({ day: 13, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  allDay(14, 2, 'Design conference', BLUE),
  timed({ day: 14, from: 11, to: 12, title: 'Opening talk', color: GREEN }),
  timed({ day: 15, from: 14, to: 16, title: 'Type workshop', color: GREY }),
  ...WEEK,
  timed({ day: 23, from: 10.5, to: 12, title: 'Launch checklist', color: BLUE }),
  timed({ day: 23, from: 14, to: 15, title: 'Piano lesson', color: RED }),
  timed({ day: 24, from: 11, to: 12.5, title: 'Writing time', color: GREY, more: free }),
  timed({ day: 24, from: 14, to: 15, title: 'Design review', color: GREEN }),
  allDay(25, 1, 'Launch day', GREEN),
  timed({ day: 25, from: 12, to: 13, title: 'Go live', color: BLUE }),
  timed({ day: 25, from: 15.5, to: 17, title: 'Team photos', color: GREEN }),
  timed({ day: 26, from: 11, to: 12, title: 'Customer feedback', color: BLUE }),
  timed({ day: 26, from: 17, to: 18, title: 'Daycare pickup', color: VIOLET }),
  timed({ day: 27, from: 13, to: 14, title: 'Launch retro', color: GREEN }),
  timed({ day: 27, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  timed({ day: 28, from: 10, to: 12, title: 'Farmers market', color: RED }),
  timed({ day: 29, from: 12, to: 14, title: 'Family lunch', color: VIOLET }),
]

/** The days of "Events at the same time", each with a case of events over each other. */
export const STACKS: CalendarEvent[] = [
  timed({ day: 20, from: 8.25, to: 9.25, title: 'Standup', color: BLUE }),
  timed({ day: 20, from: 8.75, to: 9.5, title: 'Check-in', color: GREEN }),
  timed({ day: 20, from: 10, to: 12.5, title: 'Deep work', color: AMBER, more: free }),
  timed({ day: 20, from: 10.75, to: 11.75, title: 'One to one', color: RED }),
  timed({ day: 20, from: 11.25, to: 12.25, title: 'Maybe: lunch talk', color: VIOLET, more: free }),
  timed({ day: 20, from: 13, to: 13.5, title: 'Reminder', color: BLUE }),
  timed({ day: 20, from: 13, to: 13.5, title: 'Call back', color: GREEN }),
  timed({ day: 21, from: 9, to: 10.5, title: 'Standup', color: BLUE }),
  timed({ day: 21, from: 9, to: 10, title: 'Roadmap review', color: GREEN }),
  timed({ day: 21, from: 9, to: 9.75, title: 'Dentist', color: RED }),
  timed({ day: 21, from: 11.5, to: 13, title: 'Lunch with Jonas', color: VIOLET }),
  timed({ day: 21, from: 11.5, to: 12.5, title: 'Call the school', color: AMBER }),
  timed({ day: 22, from: 9, to: 12.5, title: 'Quarter planning', color: BLUE }),
  timed({ day: 22, from: 10, to: 12, title: 'Design critique', color: GREEN }),
  timed({ day: 22, from: 11, to: 13, title: 'Mentoring', color: VIOLET }),
  timed({ day: 22, from: 12.25, to: 12.75, title: 'Pick up the parcel', color: RED }),
  ...[RED, VIOLET, BLUE].map((color) =>
    timed({ day: 23, from: 9.5, to: 11, title: 'Launch planning', color, more: { uid: 'launch' } }),
  ),
  ...[AMBER, GREEN].map((color) =>
    timed({ day: 23, from: 12, to: 13.5, title: 'Team offsite', color, more: { uid: 'offsite' } }),
  ),
  // Short stacks, from 10 minutes to 45: the title and the time stay whole, the squares only where they fit.
  ...[10, 15, 30, 45].flatMap((minutes, hour) =>
    [BLUE, AMBER].map((color) =>
      timed({
        day: 23,
        from: 14 + hour,
        to: 14 + hour + minutes / 60,
        title: `Quick sync, ${minutes} min`,
        color,
        more: { uid: `sync-${minutes}` },
      }),
    ),
  ),
]

/** What each column of "Events at the same time" shows, in the order of the days. */
export const STACK_CASES = [
  {
    name: 'Mixed kinds',
    note: 'Past events are paler but solid. Free time has an outline and a solid ground, so nothing shows through.',
  },
  { name: 'Same start', note: 'Events that start together share the width, each partly over the one before.' },
  {
    name: 'Starts later',
    note: 'An event that starts under the title of another is drawn over it, a step in from the left.',
  },
  {
    name: 'One event on three calendars',
    note: 'Copies of one event are one stack of cards. The squares name the calendars.',
  },
]

const FEED = 'ics:demo'
const PERSON = 'google:lena/ada@client.example'

/** One kind of event as the calendar draws it, and what tells it from the others. */
export interface Kind {
  name: string
  note: string
  event: CalendarEvent
}

const kind = (name: string, note: string, event: CalendarEvent): Kind => ({ name, note, event })

/** Every kind of event, from Thursday 19 to Tuesday 24: the past on Thursday, the rest from Friday on. */
export const KINDS: Kind[] = [
  kind(
    'Busy',
    'The normal event: a tint and a bar in the calendar color.',
    timed({ day: 20, from: 15.5, to: 17, title: 'Design critique', color: BLUE }),
  ),
  kind(
    'Free',
    'Does not block time. No fill, a thin outline.',
    timed({ day: 22, from: 12, to: 13, title: 'Lunch', color: AMBER, more: free }),
  ),
  kind(
    'Past',
    'Paler, with grey text. Still solid, so stacks stay clear.',
    timed({ day: 19, from: 11, to: 12.5, title: 'Roadmap review', color: GREEN }),
  ),
  kind(
    'Not answered',
    'An invitation that waits for you: a firm outline and a dot.',
    timed({ day: 23, from: 10, to: 10.5, title: 'Hiring sync', color: VIOLET, more: { response: 'pending' } }),
  ),
  kind(
    'Maybe',
    'You answered maybe: stripes over the tint.',
    timed({ day: 23, from: 12.25, to: 13, title: 'Lunch talk', color: VIOLET, more: { response: 'maybe' } }),
  ),
  kind(
    'Declined',
    'Shown only when Settings asks for it: dashed, struck through.',
    timed({ day: 22, from: 16, to: 17, title: 'Retro', color: GREEN, more: { response: 'declined' } }),
  ),
  kind(
    'The other guest said no',
    'A red cross in front of the title.',
    timed({
      day: 20,
      from: 13.5,
      to: 14.5,
      title: 'One to one',
      color: BLUE,
      more: {
        guests: [
          { email: 'lena@studio.example', response: 'accepted', self: true, organizer: true },
          { email: 'jonas@studio.example', response: 'declined' },
        ],
      },
    }),
  ),
  kind(
    'Block',
    'Time MyCal holds for an event on another calendar: hatched.',
    timed({
      day: 23,
      from: 14,
      to: 15,
      title: 'Busy',
      color: GREY,
      more: { blockOf: { sourceId: HOME, id: 'dentist' } },
    }),
  ),
  kind(
    'Block not updated',
    'A block MyCal does not move with its event now: an amber dot, as in the sync line.',
    timed({
      day: 24,
      from: 14,
      to: 15,
      title: 'Busy',
      color: GREY,
      more: { blockOf: { sourceId: HOME, id: 'dentist' }, blockStopped: 'changed' },
    }),
  ),
  kind(
    'Being saved',
    'A change the account has not confirmed yet: washed out.',
    timed({ day: 22, from: 14, to: 15, title: 'Dentist', color: RED, more: { pending: true } }),
  ),
  kind(
    'Out of office',
    'An icon in front of the title. Invitations in it are declined.',
    timed({ day: 21, from: 9, to: 18, title: 'Out of office', color: RED, more: { kind: 'outOfOffice' } }),
  ),
  kind(
    'Focus time',
    'An icon in front of the title.',
    timed({ day: 22, from: 9, to: 11, title: 'Focus time', color: VIOLET, more: { kind: 'focusTime' } }),
  ),
  kind(
    "A person's calendar, not shared",
    'Only that the person is busy, in a neutral color.',
    timed({ day: 24, from: 10, to: 11, title: 'Busy', color: GREY, more: { sourceId: PERSON, editable: false } }),
  ),
  kind(
    'Short',
    'Fifteen minutes: one line, the title only.',
    timed({ day: 23, from: 11, to: 11.25, title: 'Check-in', color: GREEN }),
  ),
  kind(
    'Over another event',
    'A ring in the ground color. See "Events at the same time".',
    timed({ day: 22, from: 9.5, to: 10, title: 'Standup', color: BLUE }),
  ),
  kind(
    'From a link, read-only',
    'Looks like any event; the details say that it cannot be changed.',
    timed({
      day: 24,
      from: 16,
      to: 16.75,
      title: 'Friday demo',
      color: GREEN,
      more: { sourceId: FEED, editable: false },
    }),
  ),
]

export const KIND_COLORS: Record<string, string> = { ...COLORS, [FEED]: GREEN, [PERSON]: GREY }

/** Colors that Google and iCloud let people pick, and that are hard to draw on. */
export const HARD_COLORS = [
  { color: '#f6bf26', name: 'Banana' },
  { color: '#e6c9a8', name: 'Sand' },
  { color: '#b3e1f7', name: 'Pale blue' },
  { color: '#616161', name: 'Graphite' },
  { color: '#0b0b0b', name: 'Black' },
  { color: '#ffffff', name: 'White' },
]

/** Each hard color on a day of its own, from Monday 23: busy, then free. */
export const HARD_EVENTS: CalendarEvent[] = HARD_COLORS.flatMap(({ name }, i) => [
  timed({ day: 23 + i, from: 10, to: 11, title: name, color: BLUE, more: { sourceId: `icloud:lena/${name}` } }),
  timed({
    day: 23 + i,
    from: 11.25,
    to: 11.75,
    title: `${name}, free`,
    color: BLUE,
    more: { sourceId: `icloud:lena/${name}`, ...free },
  }),
])

export const HARD_SOURCES: Record<string, string> = Object.fromEntries(
  HARD_COLORS.map(({ color, name }) => [`icloud:lena/${name}`, color]),
)

const office = { workingLocation: 'office' as const }
const home = { workingLocation: 'home' as const }

/** The all-day row from Monday 16 to Friday 20: where Lena works, and events of a day or more. */
export const ALL_DAY: CalendarEvent[] = [
  allDay(16, 1, 'Home', BLUE, home),
  allDay(17, 1, 'Amsterdam office', BLUE, office),
  allDay(18, 1, 'Amsterdam office', BLUE, office),
  allDay(19, 1, 'Home', BLUE, home),
  allDay(16, 3, 'Team offsite in Utrecht', GREEN),
  allDay(19, 1, 'Put the trash out', AMBER),
  allDay(20, 5, 'Out of office', RED, { kind: 'outOfOffice' }),
  allDay(17, 1, 'Mo’s birthday', VIOLET, free),
  allDay(14, 6, 'Conference', BLUE),
  allDay(20, 1, 'Company day', BLUE, { response: 'pending' }),
]

/** November in the month view. */
export const MONTH: CalendarEvent[] = [
  timed({ day: 2, ...STANDUP }),
  timed({ day: 4, from: 13, to: 14, title: 'Lunch with Jonas', color: VIOLET }),
  allDay(5, 1, 'Put the trash out', AMBER),
  timed({ day: 6, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  timed({ day: 9, ...STANDUP }),
  timed({ day: 9, from: 11, to: 12, title: 'Roadmap review', color: GREEN }),
  timed({ day: 10, from: 8.5, to: 9.5, title: 'Dentist', color: RED }),
  allDay(12, 1, 'Put the trash out', AMBER),
  timed({ day: 12, from: 13.5, to: 14.5, title: 'One to one', color: BLUE }),
  timed({ day: 13, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  allDay(14, 2, 'Conference', BLUE),
  allDay(16, 3, 'Team offsite in Utrecht', GREEN),
  timed({ day: 16, ...STANDUP }),
  timed({ day: 16, from: 14, to: 15, title: 'Dentist', color: RED }),
  timed({ day: 17, ...STANDUP }),
  timed({ day: 17, from: 13, to: 14, title: 'Lunch with Jonas', color: VIOLET }),
  timed({ day: 17, from: 15.5, to: 17, title: 'Design critique', color: BLUE }),
  timed({ day: 17, from: 17, to: 18, title: 'Drinks', color: GREEN }),
  timed({ day: 18, ...STANDUP }),
  timed({ day: 18, from: 12, to: 13, title: 'Lunch', color: AMBER, more: free }),
  allDay(19, 1, 'Put the trash out', AMBER),
  timed({ day: 19, from: 13.5, to: 14.5, title: 'One to one', color: BLUE }),
  timed({ day: 19, from: 16, to: 17, title: 'Retro', color: GREEN, more: { response: 'declined' } }),
  timed({ day: 19, from: 17, to: 18, title: 'Daycare pickup', color: VIOLET }),
  allDay(20, 5, 'Out of office', RED, { kind: 'outOfOffice' }),
  LAUNCH,
  timed({ day: 20, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  timed({ day: 21, from: 10, to: 12, title: 'Farmers market', color: RED }),
  timed({ day: 22, from: 11, to: 13, title: 'Brunch at Nora’s', color: VIOLET }),
  timed({ day: 23, ...STANDUP }),
  timed({ day: 24, from: 14, to: 15, title: 'Design review', color: BLUE, more: { response: 'pending' } }),
  allDay(26, 1, 'Put the trash out', AMBER),
  timed({ day: 27, from: 16, to: 16.75, title: 'Friday demo', color: GREEN }),
  allDay(28, 1, 'Mo’s birthday', VIOLET),
]

const YEAR_COLORS = [BLUE, GREEN, RED, VIOLET, AMBER]
const NOON = 12

/** 2026 in the year view: on each day up to three calendars have something, in a pattern that stays the same. */
export const YEAR: CalendarEvent[] = Array.from({ length: 12 }, (_, month) => month).flatMap((month) =>
  Array.from({ length: new Date(2026, month + 1, 0).getDate() }, (_day, i) => i + 1).flatMap((day) => {
    const seed = (month * 31 + day * 7) % 11
    const count = seed < 5 ? 0 : seed < 8 ? 1 : seed < 10 ? 2 : 3
    return Array.from({ length: count }, (_n, n) => {
      const color = YEAR_COLORS[(seed + n * 2 + month) % YEAR_COLORS.length] ?? BLUE
      return timed({ day, month, from: NOON + n, to: NOON + n + 1, title: 'Busy', color })
    })
  }),
)

/** The time grid's tight places, from Monday 16 to Friday 20. */
export const TIGHT: CalendarEvent[] = [
  timed({ day: 16, from: 9.5, to: 10.5, title: 'Standup', color: BLUE }),
  timed({ day: 16, from: 17.5, to: 19, title: 'Dinner with the team', color: VIOLET }),
  timed({ day: 17, from: 10, to: 11.5, title: 'Roadmap review', color: GREEN }),
  timed({ day: 18, from: 11, to: 13.5, title: 'Design critique', color: BLUE }),
  timed({ day: 18, from: 8.25, to: 9, title: 'Gym', color: RED }),
  timed({ day: 19, from: 10, to: 11, title: 'Call the school', color: AMBER }),
  timed({ day: 20, from: 10.5, to: 12.5, title: 'Launch planning', color: BLUE }),
  timed({ day: 20, from: 18.5, to: 19.5, title: 'Friday drinks', color: GREEN }),
]
