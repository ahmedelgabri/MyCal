// A plain Node server; unit tests import it, so the app's rule against `new Promise` reaches this file.
// @effect-diagnostics newPromise:off
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export const EMAIL_ICLOUD = 'calendar@example.test'
export const PASSWORD_ICLOUD = 'abcd-efgh-ijkl-mnop'
const partition = 'https://p42-caldav.icloud.com'
const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const ok = (properties: string): string =>
  `<d:propstat><d:prop>${properties}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>`
const missing =
  '<d:propstat><d:prop><a:calendar-color/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>'
const row = (href: string, inner: string): string => `<d:response><d:href>${href}</d:href>${inner}</d:response>`
const xml = (rows: string): string =>
  `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">${rows}</d:multistatus>`
const grants = (...privileges: string[]): string =>
  `<d:current-user-privilege-set>${privileges.map((name) => `<d:privilege><${name}/></d:privilege>`).join('')}</d:current-user-privilege-set>`
const davDate = (instant: string): string => instant.replaceAll(/[-:]|\.\d{3}/gu, '')

function inTimeRange(body: string, start: string, end: string): boolean {
  // The fixture leaves expansion to the client for series, and filters simple UTC events like a ranged report.
  if (/^(?:RRULE|RDATE|RECURRENCE-ID)[;:]/mu.test(body)) return true
  const from = /^DTSTART:(\d{8}T\d{6}Z)\r?$/mu.exec(body)?.[1]
  const to = /^DTEND:(\d{8}T\d{6}Z)\r?$/mu.exec(body)?.[1]
  return from === undefined || to === undefined || (from < end && to > start)
}

export const icsEvent = (uid: string, title: string, start: string, end: string, ...extra: string[]): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DAV stand-in//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SUMMARY:${title}`,
    `DTSTART:${davDate(start)}`,
    `DTEND:${davDate(end)}`,
    'DTSTAMP:20261124T120000Z',
    ...extra,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')

interface Resource {
  body: string
  tag: string
}
interface State {
  mode: 'ok' | 'offline' | 'revoked' | 'partial' | 'lost-options' | 'lost-readback'
  race: boolean
  loseWrite: boolean | 'changed' | 'offline'
  archive: boolean
  move: boolean
  scheduling: boolean
  reply: boolean
  sync: boolean
  truncateDelta?: boolean
  personalReadOnly: boolean
  refuseNextWrite?: 429 | 503
  principal: string
}
interface RecordedWrite {
  method: string
  name: string
  body: string
  condition: string | undefined
}
type Send = (status: number, body?: string, headers?: Record<string, string>) => void
export interface FakeICloud {
  url: string
  fetchDAV: typeof fetch
  state: State
  resources: Map<string, Resource>
  set: (name: string, body: string) => void
  /** Include a member in the next sync delta without changing its body or ETag. */
  touch: (name: string) => void
  stallReports: (from?: 'now' | 'next-write') => { started: Promise<void>; release: () => void }
  ranges: { start: string; end: string }[]
  writes: RecordedWrite[]
  close: () => Promise<void>
}

export async function startFakeICloud(): Promise<FakeICloud> {
  const resources = new Map<string, Resource>()
  const ranges: FakeICloud['ranges'] = []
  let version = 0
  const changedAt = new Map<string, number>()
  const touch = (name: string): void => {
    version += 1
    changedAt.set(name, version)
  }
  const set = (name: string, body: string): void => {
    touch(name)
    resources.set(name, { body, tag: `"${version}"` })
  }
  const remove = (name: string): void => {
    touch(name)
    resources.delete(name)
  }
  const writes: RecordedWrite[] = []
  let gate: { after: number; enter: () => void; wait: Promise<void>; release: () => void } | undefined
  const stallReports: FakeICloud['stallReports'] = (from = 'now') => {
    if (gate) throw new Error('Already stalling DAV reports')
    const started = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    const release = (): void => {
      if (gate?.release === release) gate = undefined
      waiting.resolve()
    }
    const after = from === 'next-write' ? writes.length + 1 : 0
    gate = { after, enter: started.resolve, wait: waiting.promise, release }
    return { started: started.promise, release }
  }
  const state: State = {
    mode: 'ok',
    race: false,
    loseWrite: false,
    archive: false,
    move: true,
    scheduling: true,
    reply: true,
    sync: false,
    personalReadOnly: false,
    principal: '/123/',
  }

  function dropRequest(method: string | undefined): boolean {
    return (
      state.mode === 'offline' ||
      (state.mode === 'lost-readback' && method === 'GET' && writes.length > 0) ||
      (state.mode === 'lost-options' && method === 'OPTIONS')
    )
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body = '', headers: Record<string, string> = {}): void => {
      res.writeHead(status, headers).end(body)
    }
    if (dropRequest(req.method)) {
      res.destroy()
      return
    }
    if (
      state.mode === 'revoked' ||
      req.headers.authorization !== `Basic ${Buffer.from(`${EMAIL_ICLOUD}:${PASSWORD_ICLOUD}`).toString('base64')}`
    ) {
      send(401)
      return
    }
    const url = req.url ?? ''
    const principal = state.principal
    const home = `${principal}calendars/`
    const collection = `${home}personal/`
    const readOnly = `${home}shared/`
    const archive = `${home}archive/`
    if (req.method === 'PROPFIND') {
      props(url, principal, home, collection, readOnly, archive, send)
      return
    }
    if (req.method === 'OPTIONS' && url === collection) {
      send(200, '', {
        DAV: state.scheduling ? '1, calendar-access, calendar-auto-schedule' : '1, calendar-access',
        ...(state.move ? { Allow: 'GET, PUT, DELETE, MOVE, REPORT, PROPFIND' } : {}),
      })
      return
    }
    if (req.method === 'REPORT') return report(req, url, collection, readOnly, archive, send)
    if (!url.startsWith(collection) && !url.startsWith(readOnly) && !url.startsWith(archive)) {
      send(404)
      return
    }
    if (url.startsWith(readOnly)) {
      send(403)
      return
    }
    const name = url.startsWith(archive) ? `archive/${url.slice(archive.length)}` : url.slice(collection.length)
    const event = resources.get(name)
    if (req.method === 'GET') {
      if (event) send(200, event.body, { ETag: event.tag, 'Content-Type': 'text/calendar' })
      else send(404)
      return
    }
    await mutate(req, res, name, archive, event, send)
  }

  async function report(
    req: IncomingMessage,
    url: string,
    collection: string,
    readOnly: string,
    archive: string,
    send: Send,
  ): Promise<void> {
    if (![collection, readOnly, archive].includes(url)) {
      send(404)
      return
    }
    const query = await read(req)
    if (gate && writes.length >= gate.after) {
      gate.enter()
      await gate.wait
    }
    if (query.startsWith('<d:sync-collection') && req.headers.depth !== '0') {
      send(400)
      return
    }
    if (state.sync && url === collection && syncReport(query, collection, send)) return
    const [, start, end] = /<c:time-range start="(\d{8}T\d{6}Z)" end="(\d{8}T\d{6}Z)"/u.exec(query) ?? []
    if (!query.includes('<c:calendar-data/>') || start === undefined || end === undefined) {
      send(400)
      return
    }
    ranges.push({ start, end })
    const prefix = url === archive ? 'archive/' : ''
    const rows =
      url === readOnly
        ? []
        : [...resources]
            .filter(([name, event]) => name.includes('/') === !!prefix && inTimeRange(event.body, start, end))
            .map(([name, event]) =>
              row(
                `${url}${name.slice(prefix.length)}`,
                ok(`<d:getetag>${event.tag}</d:getetag><c:calendar-data>${escape(event.body)}</c:calendar-data>`),
              ),
            )
    if (state.mode === 'partial') rows.push(row(collection, '<d:status>HTTP/1.1 507 Insufficient Storage</d:status>'))
    send(207, xml(rows.join('')))
  }

  function syncReport(query: string, collection: string, send: Send): boolean {
    if (query.startsWith('<d:sync-collection')) {
      const token = /<d:sync-token>fixture-(\d+)<\/d:sync-token>/u.exec(query)?.[1] ?? ''
      if (token === '') {
        send(403, '<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>')
        return true
      }
      if (state.truncateDelta === true) {
        send(207, xml(row(collection, '<d:status>HTTP/1.1 507 Insufficient Storage</d:status>')))
        return true
      }
      const rows = [...changedAt]
        .filter(([name, at]) => !name.includes('/') && at > Number(token))
        .map(([name]) => {
          const resource = resources.get(name)
          return row(
            `${collection}${name}`,
            resource ? ok(`<d:getetag>${resource.tag}</d:getetag>`) : '<d:status>HTTP/1.1 404 Not Found</d:status>',
          )
        })
      send(207, xml(`${rows.join('')}<d:sync-token>fixture-${version}</d:sync-token>`))
      return true
    }
    if (!query.startsWith('<c:calendar-multiget')) return false
    const rows = Array.from(query.matchAll(/<d:href>([^<]+)<\/d:href>/gu)).flatMap((match) => {
      const href = match[1] ?? ''
      const event = resources.get(href.slice(collection.length))
      return event
        ? [row(href, ok(`<d:getetag>${event.tag}</d:getetag><c:calendar-data>${escape(event.body)}</c:calendar-data>`))]
        : []
    })
    send(207, xml(state.mode === 'partial' ? '' : rows.join('')))
    return true
  }

  function props(
    url: string,
    principal: string,
    home: string,
    collection: string,
    readOnly: string,
    archive: string,
    send: Send,
  ): void {
    if (url === '/.well-known/caldav') {
      send(307, '', { Location: `${partition}/` })
      return
    }
    if (url === '/') {
      send(
        207,
        xml(row(principal, ok(`<d:current-user-principal><d:href>${principal}</d:href></d:current-user-principal>`))),
      )
      return
    }
    if (url === principal) {
      send(
        207,
        xml(
          row(
            principal,
            ok(
              `<c:calendar-home-set><d:href>${partition.replace('.com', '.com:443')}${home}</d:href></c:calendar-home-set><c:calendar-user-address-set><d:href>mailto:${EMAIL_ICLOUD}</d:href><d:href>mailto:alias@example.test</d:href></c:calendar-user-address-set><c:schedule-outbox-URL><d:href>${home}outbox/</d:href></c:schedule-outbox-URL>`,
            ),
          ),
        ),
      )
      return
    }
    if (url === home) {
      const type = '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>'
      const events = '<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>'
      const personal = state.personalReadOnly
        ? grants('d:read')
        : grants('d:read', 'd:bind', 'd:unbind', 'd:write-content')
      const sync = state.sync
        ? '<d:supported-report-set><d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report></d:supported-report-set>'
        : ''
      const extra = state.archive
        ? row(archive, ok(`${type}<d:displayname>Archive</d:displayname>${events}${grants('d:read', 'd:bind')}`))
        : ''
      send(
        207,
        xml(
          row(home, ok('<d:resourcetype><d:collection/></d:resourcetype>')) +
            extra +
            row(
              collection,
              ok(
                `${type}<d:displayname>Direct Personal</d:displayname>${events}<d:owner><d:href>${principal}</d:href></d:owner>${personal}<a:calendar-color>#aa33eeff</a:calendar-color>${sync}`,
              ),
            ) +
            row(
              readOnly,
              ok(`${type}<d:displayname>Shared View</d:displayname>${events}${grants('d:read')}`) + missing,
            ) +
            row(
              `${home}tasks/`,
              ok(
                `${type}<c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>`,
              ),
            ),
        ),
      )
      return
    }
    if (state.sync && url === collection) {
      send(207, xml(row(url, ok(`<d:sync-token>fixture-${version}</d:sync-token>`))))
      return
    }
    if (url === `${home}outbox/`) {
      send(207, xml(row(url, ok(grants('c:schedule-send-invite', ...(state.reply ? ['c:schedule-send-reply'] : []))))))
      return
    }
    send(404)
  }

  function dropped(res: ServerResponse): boolean {
    if (state.loseWrite === false) return false
    if (state.loseWrite === 'offline') state.mode = 'offline'
    state.loseWrite = false
    res.destroy()
    return true
  }

  function applyMutation(method: string, name: string, body: string): void {
    if (method === 'DELETE') remove(name)
    else set(name, state.loseWrite === 'changed' ? body.replace(/SUMMARY:[^\r\n]+/u, 'SUMMARY:Changed') : body)
  }

  async function mutate(
    req: IncomingMessage,
    res: ServerResponse,
    name: string,
    archive: string,
    event: Resource | undefined,
    send: Send,
  ): Promise<void> {
    if (req.method === 'MOVE') {
      const destination = String(req.headers.destination)
      writes.push({ method: 'MOVE', name, body: destination, condition: req.headers['if-match'] })
      if (
        destination !== `${partition}${archive}${name}` ||
        req.headers.overwrite !== 'F' ||
        !event ||
        req.headers['if-match'] !== event.tag ||
        resources.has(`archive/${name}`)
      ) {
        send(412)
        return
      }
      set(`archive/${name}`, event.body)
      remove(name)
      if (!dropped(res)) send(201)
      return
    }
    if (req.method !== 'PUT' && req.method !== 'DELETE') {
      send(405)
      return
    }
    const body = await read(req)
    const condition = req.headers['if-match'] ?? req.headers['if-none-match']
    writes.push({ method: req.method, name, body, condition })
    if (state.refuseNextWrite !== undefined) {
      const status = state.refuseNextWrite
      delete state.refuseNextWrite
      send(status)
      return
    }
    if (event && state.race) {
      state.race = false
      set(name, event.body.replace(/SUMMARY:[^\r\n]+/u, 'SUMMARY:Newer version'))
      send(412)
      return
    }
    if (event ? req.headers['if-match'] !== event.tag : req.method !== 'PUT' || req.headers['if-none-match'] !== '*') {
      send(412)
      return
    }
    applyMutation(req.method, name, body)
    if (!dropped(res)) send(event ? 204 : 201)
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      res.writeHead(500).end()
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('No DAV fixture address')
  const url = `http://127.0.0.1:${address.port}`
  const fetchDAV: typeof fetch = async (input, init) => {
    const target = new URL(url)
    target.pathname = new URL(input instanceof Request ? input.url : input).pathname
    return fetch(target, init)
  }
  return {
    url,
    fetchDAV,
    state,
    resources,
    set,
    touch,
    stallReports,
    ranges,
    writes,
    close: async (): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        gate?.release()
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      }),
  }
}

async function read(req: IncomingMessage): Promise<string> {
  req.setEncoding('utf8')
  let body = ''
  for await (const chunk of req) body += String(chunk)
  return body
}
