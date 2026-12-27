import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

/** A Google Calendar event as the API returns it; only the fields MyCal reads. */
export interface FakeEvent {
  id: string
  summary: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  recurringEventId?: string
  eventType?: string
  extendedProperties?: { private?: Record<string, string> }
  [field: string]: unknown
}

export interface FakeCalendar {
  id: string
  summary: string
  backgroundColor: string
  accessRole: 'owner' | 'reader'
  primary?: boolean
  conferenceProperties?: { allowedConferenceSolutionTypes: string[] }
  events: FakeEvent[]
}

interface RecordedRequest {
  method: string
  path: string
  body: unknown
  /** Whether MyCal asked Google to email the guests: `all`, `none`, or null when it did not say. */
  sendUpdates: string | null
  conferenceDataVersion: string | null
}

export interface FakeGoogle {
  url: string
  email: string
  calendars: FakeCalendar[]
  writes: RecordedRequest[]
  /** Scopes the user unticks on the sign-in page: the token then comes without them. */
  withheld: string[]
  /** Google issues an expired access token and refuses to refresh it. */
  expiredGrant: boolean
  scopes: string[]
  contacts: { name: string; email: string }[]
  rooms?: { resourceName: string; resourceEmail: string }[]
  /** How many writes to carry out and then cut off before the answer, as when the connection drops. */
  loseAnswers: number
  /** While true, every request is cut off, as when the Mac has no connection. */
  offline: boolean
  /** How long a request that changes something takes to arrive, in milliseconds, as over a real network. */
  writeDelayMs: number
  beforeWrite?: () => void
  writeGate?: Promise<void>
  eventListGate?: Promise<void>
  beforeEventList?: (calendarId: string, query: URLSearchParams) => Promise<void>
  refusedLists: Set<string>
  refuseImports: boolean
  /** Missing events whose exact GET returns 410 rather than 404, keyed by calendar ID/event ID. */
  gone: Set<string>
  /**
   * IDs that hold another event than the lists say: read by its ID, such an event has another UID. As when
   * an event was replaced and MyCal has not synced yet.
   */
  replaced: Set<string>
  /**
   * Other people's calendars, by their address as the calendar's ID. `shared` lets the account read the
   * events; without it Google only tells when the person is busy.
   */
  people: (FakeCalendar & { shared: boolean })[]
  updateChecks: number
  updateGate?: Promise<void>
  /** What the feed of MyCal Next offers, and the archive that `/update.tar.gz` gives. */
  tauriUpdate?: { feed: unknown; archive: Buffer }
  close: () => Promise<void>
}

const unsignedJwt = (claims: Record<string, unknown>): string =>
  ['{"alg":"none"}', JSON.stringify(claims)].map((part) => Buffer.from(part).toString('base64url')).join('.') + '.'

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

const startOf = (event: FakeEvent): number => Date.parse(event.start.dateTime ?? `${event.start.date}T00:00:00`)
const endOf = (event: FakeEvent): number => Date.parse(event.end.dateTime ?? `${event.end.date}T00:00:00`)

/** Google's version of an event: it changes with any change, also one a test makes in place. */
function etagOf(event: FakeEvent): string {
  const { etag: _etag, ...content } = event
  return `"${createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16)}"`
}

/** As Google gives every event: its version, and a UID. */
const stamped = (event: FakeEvent): FakeEvent => ({
  iCalUID: `${event.recurringEventId ?? event.id}@google.com`,
  ...event,
  etag: etagOf(event),
})

/**
 * A PATCH as Google applies it: fields replace, and private extended properties merge key by key, a
 * null taking a key away. `raw` is the body with its nulls.
 */
function patchEvent(
  event: FakeEvent,
  body: object,
  raw: { extendedProperties?: { private?: Record<string, string | null> } },
): void {
  const before = event.extendedProperties?.private ?? {}
  Object.assign(event, body)
  const changes = raw.extendedProperties?.private
  if (changes === undefined) return
  const merged = Object.entries({ ...before, ...changes }).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  )
  event.extendedProperties = { private: Object.fromEntries(merged) }
}

function sendJson(res: http.ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body))
}

/** Carries the request out, then drops the connection where the answer would go. */
function loseAnswer(res: http.ServerResponse): void {
  res.writeHead = (): http.ServerResponse => res
  res.end = (): http.ServerResponse => {
    res.socket?.destroy()
    return res
  }
}

/** Whether a request arrives: one that changes something takes a while, and never comes if MyCal quit meanwhile. */
async function arrives(google: FakeGoogle, req: http.IncomingMessage): Promise<boolean> {
  if (req.method === 'GET') return true
  if (google.writeDelayMs > 0) {
    await new Promise((resolve) => {
      setTimeout(resolve, google.writeDelayMs)
    })
  }
  google.beforeWrite?.()
  await google.writeGate
  return !req.socket.destroyed
}

/**
 * Sign-in: redirect straight back with a code, as if the user approved, then hand out fake tokens.
 */
function handleOAuth(url: URL, body: string, res: http.ServerResponse, google: FakeGoogle): boolean {
  const { email } = google
  if (url.pathname === '/o/oauth2/v2/auth') {
    google.scopes = (url.searchParams.get('scope') ?? '').split(' ')
    const back = new URL(url.searchParams.get('redirect_uri') ?? '')
    back.searchParams.set('code', 'e2e-code')
    back.searchParams.set('state', url.searchParams.get('state') ?? '')
    res.writeHead(302, { Location: back.toString() }).end()
    return true
  }
  if (url.pathname === '/token') {
    if (google.expiredGrant && new URLSearchParams(body).get('grant_type') === 'refresh_token') {
      sendJson(res, 400, { error: 'invalid_grant' })
      return true
    }
    sendJson(res, 200, {
      access_token: 'e2e-access',
      refresh_token: 'e2e-refresh',
      expires_in: google.expiredGrant ? 0 : 3600,
      id_token: unsignedJwt({ email }),
      scope: google.scopes.filter((scope) => !google.withheld.includes(scope)).join(' '),
    })
    return true
  }
  return false
}

/** Requests outside the Calendar API, and free/busy queries. */
function handleOtherServices(path: string, body: string, res: http.ServerResponse, google: FakeGoogle): boolean {
  if (path === '/people/v1/people/me/connections') {
    sendJson(res, 200, {
      connections: google.contacts.map(({ name, email }) => ({
        names: [{ displayName: name }],
        emailAddresses: [{ value: email }],
      })),
    })
    return true
  }
  if (path === '/people/v1/otherContacts') {
    sendJson(res, 200, { otherContacts: [] })
    return true
  }
  if (path === '/people/v1/people:listDirectoryPeople') {
    sendJson(res, 403, { error: { message: 'No directory access' } })
    return true
  }
  if (path === '/admin/directory/v1/customer/my_customer/resources/calendars') {
    if (google.rooms) sendJson(res, 200, { items: google.rooms })
    else sendJson(res, 403, { error: { message: 'No room directory access' } })
    return true
  }
  if (path === '/calendar/v3/freeBusy') {
    // Rooms are calendars of the account; other people's are looked up.
    sendJson(res, 200, busyTimes(JSON.parse(body) as BusyQuery, [...google.calendars, ...google.people]))
    return true
  }
  if (path === '/tauri.json') {
    if (google.tauriUpdate) sendJson(res, 200, google.tauriUpdate.feed)
    else res.writeHead(204).end()
    return true
  }
  if (path === '/update.tar.gz') {
    res.end(google.tauriUpdate?.archive)
    return true
  }
  if (path === '/releases.json') {
    // Exercise the real macOS updater without offering a download to the development app.
    res.setHeader('Cache-Control', 'no-store')
    sendJson(res, 200, { currentRelease: '0.0.0', releases: [] })
    return true
  }
  return false
}

/**
 * A request's JSON body. Google drops null fields when it stores an event (MyCal sends `date: null` for
 * timed events), but a null in private extended properties takes a key away, so the body as sent is kept.
 */
function bodyOf(text: string): { body: unknown; raw: unknown } {
  if (text === '') return { body: undefined, raw: undefined }
  return {
    body: JSON.parse(text, (_key, value: unknown) => value ?? undefined) as unknown,
    raw: JSON.parse(text) as unknown,
  }
}

interface ApiRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
  /** The body as sent, with its nulls. */
  raw: unknown
  headers: http.IncomingHttpHeaders
}

function handleCalendarList(request: ApiRequest, res: http.ServerResponse, calendars: FakeCalendar[]): boolean {
  if (request.path !== '/users/me/calendarList') return false
  sendJson(res, 200, { items: calendars.map(({ events: _events, ...calendar }) => calendar) })
  return true
}

/** An occurrence whose series lists its day in an EXDATE line no longer exists. */
function isExcluded(calendar: FakeCalendar, event: FakeEvent): boolean {
  const series = calendar.events.find((e) => e.id === event.recurringEventId)
  const day = (event.start.date ?? '').replaceAll('-', '')
  const lines = (series?.recurrence as string[] | undefined) ?? []
  return day !== '' && lines.some((line) => line.startsWith('EXDATE') && line.endsWith(day))
}

/** What a list returned, kept under its sync token: the time span asked for and each event as it was. */
interface SyncPoint {
  min: number
  max: number
  events: Map<string, string>
}

/**
 * Lists a calendar's events as Google does: in full for a time span, or, with the sync token of an
 * earlier list, only what changed in that list's span since. A token it does not know is 410 Gone.
 */
async function listEvents(
  request: ApiRequest,
  res: http.ServerResponse,
  calendar: FakeCalendar,
  syncPoints: Map<string, SyncPoint>,
  google: FakeGoogle,
): Promise<void> {
  await google.eventListGate
  await google.beforeEventList?.(calendar.id, request.query)
  if (google.refusedLists.has(calendar.id)) {
    sendJson(res, 403, { error: { message: `List refused: ${calendar.id}` } })
    return
  }
  const token = request.query.get('syncToken')
  const since = token === null ? undefined : syncPoints.get(token)
  if (token !== null && !since) {
    sendJson(res, 410, { error: { message: 'Sync token is no longer valid, a full sync is required.' } })
    return
  }
  const min = since?.min ?? Date.parse(request.query.get('timeMin') ?? '')
  const max = since?.max ?? Date.parse(request.query.get('timeMax') ?? '')
  const current = calendar.events.filter((e) => startOf(e) < max && endOf(e) > min && !isExcluded(calendar, e))
  const now = new Map(current.map((event) => [event.id, JSON.stringify(event)]))
  const nextSyncToken = `sync-${syncPoints.size + 1}`
  syncPoints.set(nextSyncToken, { min, max, events: now })
  const items = since
    ? [
        ...current.filter((event) => since.events.get(event.id) !== now.get(event.id)),
        ...[...since.events.keys()].filter((id) => !now.has(id)).map((id) => ({ id, status: 'cancelled' })),
      ]
    : current
  sendJson(res, 200, { items: items.map((item) => ('summary' in item ? stamped(item) : item)), nextSyncToken })
}

/** One event read by its ID: with another UID when another event took over the ID. */
const readById = (event: FakeEvent, replaced: Set<string>): FakeEvent =>
  replaced.has(event.id) ? { ...stamped(event), iCalUID: 'replaced@google.com' } : stamped(event)

/** A write with `If-Match` for a version the event is no longer at. */
function changedSince(request: ApiRequest, event: FakeEvent): boolean {
  const ifMatch = request.headers['if-match']
  return ifMatch !== undefined && ifMatch !== etagOf(event)
}

function createEvent(request: ApiRequest, res: http.ServerResponse, calendar: FakeCalendar, newId: () => string): void {
  // As Google: the client can choose the ID, and an ID that is taken is refused.
  const asked = (request.body as { id?: string }).id
  if (asked !== undefined && calendar.events.some((e) => e.id === asked)) {
    sendJson(res, 409, { error: { message: 'The requested identifier already exists.' } })
    return
  }
  const created = { ...(request.body as object), id: asked ?? newId() } as FakeEvent
  if (request.query.get('conferenceDataVersion') === '1' && 'conferenceData' in created) {
    created['hangoutLink'] = 'https://meet.google.com/abc-defg-hij'
  }
  calendar.events.push(created)
  sendJson(res, 200, stamped(created))
}

function changeEvent(request: ApiRequest, res: http.ServerResponse, event: FakeEvent): void {
  if (event.eventType === 'workingLocation' && event.recurringEventId !== undefined) {
    // As real Google does: one occurrence of a repeating working location cannot change.
    sendJson(res, 400, {
      error: {
        message: 'Attempt made to modify a working location event in a way that is not valid for this event type.',
      },
    })
    return
  }
  patchEvent(event, request.body as object, request.raw as object)
  sendJson(res, 200, stamped(event))
}

function handleEvents(
  request: ApiRequest,
  res: http.ServerResponse,
  calendar: FakeCalendar,
  eventId: string | undefined,
  newId: () => string,
  deleted: Set<string>,
  google: FakeGoogle,
): void {
  const event = calendar.events.find((e) => e.id === eventId)
  if (event && changedSince(request, event)) {
    sendJson(res, 412, { error: { message: 'Precondition Failed' } })
    return
  }
  if (request.method === 'POST') {
    if (eventId === 'import' && google.refuseImports) sendJson(res, 403, { error: { message: 'Import refused' } })
    else createEvent(request, res, calendar, newId)
    return
  }
  if (!event && request.method === 'GET' && eventId !== undefined) {
    const key = `${calendar.id}/${eventId}`
    if (google.gone.has(key)) {
      sendJson(res, 410, { error: { message: 'Gone' } })
      return
    }
    if (deleted.has(key)) {
      // As Google keeps a deleted event for a while: its ID, as cancelled.
      sendJson(res, 200, { id: eventId, status: 'cancelled' })
      return
    }
  }
  if (!event) {
    sendJson(res, 404, { error: { message: `No event ${eventId}` } })
    return
  }
  if (request.method === 'PATCH') {
    changeEvent(request, res, event)
    return
  }
  if (request.method === 'DELETE') {
    // A series goes with its occurrences.
    const gone = calendar.events.filter((e) => e === event || e.recurringEventId === event.id)
    calendar.events = calendar.events.filter((e) => !gone.includes(e))
    for (const e of gone) deleted.add(`${calendar.id}/${e.id}`)
    sendJson(res, 204)
    return
  }
  sendJson(res, 200, readById(event, google.replaced))
}

interface BusyQuery {
  timeMin: string
  timeMax: string
  items: { id: string }[]
}

/** Google's freeBusy.query: when each asked-for calendar is busy, whether it is shared or not. */
function busyTimes({ timeMin, timeMax, items }: BusyQuery, people: FakeCalendar[]): unknown {
  return {
    calendars: Object.fromEntries(
      items.map(({ id }) => {
        const person = people.find((calendar) => calendar.id === id)
        if (!person) return [id, { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] }]
        const busy = person.events
          .filter((event) => startOf(event) < Date.parse(timeMax) && endOf(event) > Date.parse(timeMin))
          .map((event) => ({ start: event.start.dateTime, end: event.end.dateTime }))
        return [id, { busy }]
      }),
    ),
  }
}

/** Google's events.move: the event keeps its ID and changes calendar. */
function moveEvent(
  calendars: FakeCalendar[],
  match: RegExpExecArray,
  destination: string,
  res: http.ServerResponse,
): void {
  const from = calendars.find((c) => c.id === decodeURIComponent(match[1] ?? ''))
  const to = calendars.find((c) => c.id === destination)
  const event = from?.events.find((e) => e.id === decodeURIComponent(match[2] ?? ''))
  if (!from || !to || !event) {
    sendJson(res, 404, { error: { message: 'Not found' } })
    return
  }
  from.events.splice(from.events.indexOf(event), 1)
  to.events.push(event)
  sendJson(res, 200, event)
}

/**
 * Stands in for Google's OAuth and Calendar API in end-to-end tests: one signed-in account whose calendars
 * and events live in memory.
 */
export async function startFakeGoogle(email: string, calendars: FakeCalendar[]): Promise<FakeGoogle> {
  const writes: RecordedRequest[] = []
  const syncPoints = new Map<string, SyncPoint>()
  const deleted = new Set<string>()
  let created = 0
  const newId = (): string => {
    created += 1
    return `created-${created}`
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const text = await readBody(req)
    if (handleOAuth(url, text, res, google)) return
    if (url.pathname === '/tauri.json' || url.pathname === '/releases.json') {
      google.updateChecks += 1
      await google.updateGate
    }
    if (handleOtherServices(url.pathname, text, res, google)) return
    const request: ApiRequest = {
      method: req.method ?? 'GET',
      path: url.pathname.replace(/^\/calendar\/v3/u, ''),
      query: url.searchParams,
      ...bodyOf(text),
      headers: req.headers,
    }
    if (request.method !== 'GET') {
      writes.push({
        method: request.method,
        path: request.path,
        body: request.body,
        sendUpdates: request.query.get('sendUpdates'),
        conferenceDataVersion: request.query.get('conferenceDataVersion'),
      })
    }
    if (handleCalendarList(request, res, calendars)) return

    const move = /^\/calendars\/([^/]+)\/events\/([^/]+)\/move$/u.exec(request.path)
    if (move && request.method === 'POST') {
      moveEvent(calendars, move, request.query.get('destination') ?? '', res)
      return
    }

    const match = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/u.exec(request.path)
    const readable = [...calendars, ...google.people.filter((person) => person.shared)]
    const calendar = readable.find((c) => c.id === decodeURIComponent(match?.[1] ?? ''))
    if (!match || !calendar) {
      sendJson(res, 404, { error: { message: `Not found: ${request.method} ${url.pathname}` } })
      return
    }
    // Carried out below, with no answer.
    if (request.method !== 'GET' && google.loseAnswers > 0) {
      google.loseAnswers -= 1
      loseAnswer(res)
    }
    const eventId = match[2] === undefined ? undefined : decodeURIComponent(match[2])
    if (request.method === 'GET' && eventId === undefined) {
      await listEvents(request, res, calendar, syncPoints, google)
      return
    }
    handleEvents(request, res, calendar, eventId, newId, deleted, google)
  }

  const server = http.createServer((req, res) => {
    if (google.offline) req.socket.destroy()
    else void arrives(google, req).then(async (arrived) => (arrived ? handle(req, res) : undefined))
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo

  const google: FakeGoogle = {
    url: `http://127.0.0.1:${port}`,
    email,
    calendars,
    writes,
    withheld: [],
    expiredGrant: false,
    scopes: [],
    contacts: [],
    loseAnswers: 0,
    offline: false,
    writeDelayMs: 0,
    refusedLists: new Set(),
    refuseImports: false,
    gone: new Set(),
    replaced: new Set(),
    people: [],
    updateChecks: 0,
    close: async () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve()
        })
      }),
  }
  return google
}
