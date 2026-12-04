import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'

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
  events: FakeEvent[]
}

interface RecordedRequest {
  method: string
  path: string
  body: unknown
  /** Whether MyCal asked Google to email the guests: `all`, `none`, or null when it did not say. */
  sendUpdates: string | null
}

export interface FakeGoogle {
  url: string
  email: string
  calendars: FakeCalendar[]
  writes: RecordedRequest[]
  /** Scopes the user unticks on the sign-in page: the token then comes without them. */
  withheld: string[]
  /** How many writes to carry out and then cut off before the answer, as when the connection drops. */
  loseAnswers: number
  /** How many writes to answer with a 503, as when Google is busy for a while. */
  busyWrites: number
  /** While true, every request is cut off, as when the Mac has no connection. */
  offline: boolean
  /** How long a request that changes something takes to arrive, in milliseconds, as over a real network. */
  writeDelayMs: number
  /** How long the list of calendars takes to come, in milliseconds: events from the store are drawn first. */
  calendarListDelayMs: number
  /**
   * IDs that hold another event than the lists say: read by its ID, such an event has another UID. As when
   * an event was replaced and MyCal has not synced yet.
   */
  replaced: Set<string>
  /** While true, every change to an event is refused, as for a calendar the user may not change. */
  refuseWrites: boolean
  /**
   * While true, Google has taken MyCal's access back: the API answers 401 and a refresh token gets
   * `invalid_grant`. A new sign-in in the browser still works, and sets this to false.
   */
  revoked: boolean
  /** The account's contacts, as the People API lists them. Reading them needs the contact scopes. */
  contacts: { name?: string; email: string }[]
  /** False while the People API is not enabled in the user's Google project. */
  peopleApi: boolean
  /**
   * The Workspace's rooms, as the Admin SDK lists them, or `refused` as Google answers a user who is no
   * admin. Calendars of rooms the user added are in `calendars`, apart from this list.
   */
  workspaceRooms: { resourceEmail: string; generatedResourceName: string }[] | 'refused'
  /**
   * Other people's calendars, by their address as the calendar's ID. `shared` lets the account read the
   * events; without it Google only tells when the person is busy.
   */
  people: (FakeCalendar & { shared: boolean })[]
  /** MyCal's Homebrew cask as the tap publishes it, served as `<url>/homebrew/mycal.rb`; undefined for none yet. */
  cask?: string
  /** Calendar feeds by name, served as `<url>/feeds/<name>`: any server can publish one, so this one does too. */
  feeds: Record<string, string>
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
  if (req.method === 'GET' || google.writeDelayMs === 0) return true
  await new Promise((resolve) => {
    setTimeout(resolve, google.writeDelayMs)
  })
  return !req.socket.destroyed
}

/**
 * A write that Google turns down as the test asks: busy for a while, or for good. True when it answered.
 * A write whose answer is to be lost is carried out, so it is not answered here.
 */
function answeredWrite(google: FakeGoogle, res: http.ServerResponse): boolean {
  if (google.busyWrites > 0) {
    google.busyWrites -= 1
    sendJson(res, 503, { error: { message: 'Backend Error' } })
    return true
  }
  if (google.refuseWrites) {
    sendJson(res, 403, { error: { message: 'You need to have writer access to this calendar.' } })
    return true
  }
  // Carried out below, with no answer.
  if (google.loseAnswers > 0) {
    google.loseAnswers -= 1
    loseAnswer(res)
  }
  return false
}

/**
 * Sign-in: redirect straight back with a code, as if the user approved, then hand out fake tokens.
 * `asked` keeps the scopes of the last sign-in page, which the token then says were allowed.
 */
function handleOAuth(
  url: URL,
  res: http.ServerResponse,
  google: Pick<FakeGoogle, 'email' | 'withheld'>,
  asked: { scope: string },
): boolean {
  const { email } = google
  if (url.pathname === '/o/oauth2/v2/auth') {
    asked.scope = url.searchParams.get('scope') ?? ''
    const back = new URL(url.searchParams.get('redirect_uri') ?? '')
    back.searchParams.set('code', 'e2e-code')
    back.searchParams.set('state', url.searchParams.get('state') ?? '')
    res.writeHead(302, { Location: back.toString() }).end()
    return true
  }
  if (url.pathname === '/token') {
    sendJson(res, 200, {
      access_token: 'e2e-access',
      refresh_token: 'e2e-refresh',
      expires_in: 3600,
      id_token: unsignedJwt({ email }),
      scope: asked.scope
        .split(' ')
        .filter((scope) => !google.withheld.includes(scope))
        .join(' '),
    })
    return true
  }
  return false
}

/** The People API's three lists. As for a personal account, there is no organization directory. */
function handlePeople(path: string, res: http.ServerResponse, google: FakeGoogle): void {
  const people = google.contacts.map(({ name, email }) => ({
    ...(name === undefined ? {} : { names: [{ displayName: name }] }),
    emailAddresses: [{ value: email }],
  }))
  if (!google.peopleApi) {
    sendJson(res, 403, { error: { message: 'People API has not been used in this project before or it is disabled.' } })
    return
  }
  if (path === '/people/me/connections') {
    sendJson(res, 200, { connections: people })
    return
  }
  if (path === '/otherContacts') {
    sendJson(res, 200, { otherContacts: [] })
    return
  }
  sendJson(res, 403, { error: { message: 'Must be a G Suite domain user.' } })
}

/** What is not a calendar's events: when people are busy, the calendar feeds this server publishes, and the People API. */
function handleOtherServices(path: string, body: string, res: http.ServerResponse, google: FakeGoogle): boolean {
  if (path === '/calendar/v3/freeBusy') {
    // Rooms are calendars of the account; other people's are looked up.
    sendJson(res, 200, busyTimes(JSON.parse(body) as BusyQuery, [...google.calendars, ...google.people]))
    return true
  }
  if (path === '/homebrew/mycal.rb') {
    if (google.cask === undefined) sendJson(res, 404, { error: { message: 'Not found' } })
    else res.writeHead(200, { 'Content-Type': 'text/plain' }).end(google.cask)
    return true
  }
  if (path.startsWith('/feeds/')) {
    const feed = google.feeds[path.slice('/feeds/'.length)]
    if (feed === undefined) sendJson(res, 404, { error: { message: 'Not found' } })
    else res.writeHead(200, { 'Content-Type': 'text/calendar' }).end(feed)
    return true
  }
  if (path === '/admin/directory/v1/customer/my_customer/resources/calendars') {
    if (google.workspaceRooms === 'refused')
      sendJson(res, 403, { error: { message: 'Not Authorized to access this resource/api' } })
    else sendJson(res, 200, { items: google.workspaceRooms })
    return true
  }
  if (!path.startsWith('/people/v1/')) return false
  handlePeople(path.slice('/people/v1'.length), res, google)
  return true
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

async function handleCalendarList(
  request: ApiRequest,
  res: http.ServerResponse,
  calendars: FakeCalendar[],
  listDelayMs: number,
): Promise<boolean> {
  if (request.path === '/users/me/calendarList') {
    await wait(listDelayMs)
    sendJson(res, 200, { items: calendars.map(({ events: _events, ...calendar }) => calendar) })
    return true
  }
  const match = /^\/users\/me\/calendarList\/([^/]+)$/u.exec(request.path)
  if (!match || request.method !== 'PATCH') return false
  const calendar = calendars.find((c) => c.id === decodeURIComponent(match[1] ?? ''))
  if (calendar) calendar.backgroundColor = String((request.body as { backgroundColor?: string }).backgroundColor)
  sendJson(res, calendar ? 200 : 404, calendar)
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
function listEvents(
  request: ApiRequest,
  res: http.ServerResponse,
  calendar: FakeCalendar,
  syncPoints: Map<string, SyncPoint>,
): void {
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
  syncPoints: Map<string, SyncPoint>,
  deleted: Set<string>,
  replaced: Set<string>,
): void {
  const event = calendar.events.find((e) => e.id === eventId)
  if (event && changedSince(request, event)) {
    sendJson(res, 412, { error: { message: 'Precondition Failed' } })
    return
  }
  if (request.method === 'GET' && eventId === undefined) {
    listEvents(request, res, calendar, syncPoints)
    return
  }
  if (request.method === 'POST') {
    createEvent(request, res, calendar, newId)
    return
  }
  if (!event && request.method === 'GET' && eventId !== undefined && deleted.has(`${calendar.id}/${eventId}`)) {
    // As Google keeps a deleted event for a while: its ID, as cancelled.
    sendJson(res, 200, { id: eventId, status: 'cancelled' })
    return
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
  sendJson(res, 200, readById(event, replaced))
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
  const asked = { scope: '' }
  let created = 0
  const newId = (): string => {
    created += 1
    return `created-${created}`
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const text = await readBody(req)
    if (url.pathname === '/token' && google.revoked) {
      if (text.includes('grant_type=refresh_token')) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })
        return
      }
      // A new sign-in: access is back.
      google.revoked = false
    }
    if (handleOAuth(url, res, google, asked)) return
    if (google.revoked) {
      sendJson(res, 401, { error: { message: 'Invalid Credentials' } })
      return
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
      })
    }
    if (await handleCalendarList(request, res, calendars, google.calendarListDelayMs)) return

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
    if (request.method !== 'GET' && answeredWrite(google, res)) return
    const eventId = match[2] === undefined ? undefined : decodeURIComponent(match[2])
    handleEvents(request, res, calendar, eventId, newId, syncPoints, deleted, google.replaced)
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
    busyWrites: 0,
    loseAnswers: 0,
    offline: false,
    writeDelayMs: 0,
    calendarListDelayMs: 0,
    replaced: new Set(),
    refuseWrites: false,
    revoked: false,
    contacts: [],
    peopleApi: true,
    workspaceRooms: [],
    feeds: {},
    people: [],
    close: async () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve()
        })
      }),
  }
  return google
}
