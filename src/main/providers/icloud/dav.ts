import { DOMParser } from '@xmldom/xmldom'
import { Effect } from 'effect'

import { ApiError, BadAnswer, NotSupported, Offline } from '../../../shared/errors'

type XmlElement = ReturnType<DOMParser['parseFromString']>['documentElement']
interface DavResponse {
  url: URL
  response: Response
}
export type DavClient = (url: URL, init: RequestInit, discovery?: boolean) => Effect.Effect<DavResponse, DavError>

/** What can go wrong talking to iCloud: what the user or iCloud can cause, not a fault in MyCal. */
export type ICloudError = ApiError | BadAnswer | Offline | NotSupported
type DavError = BadAnswer | Offline

const isICloudError = (error: unknown): error is ICloudError =>
  error instanceof ApiError || error instanceof BadAnswer || error instanceof Offline || error instanceof NotSupported

/**
 * Runs code that throws on what it reads, such as a check of a URL or a parser. What iCloud sent or the
 * account allows fails the effect; anything else is a fault in MyCal.
 */
export const known = <A>(run: () => A): Effect.Effect<A, ICloudError> =>
  Effect.sync(run).pipe(
    Effect.catchDefect((defect) => (isICloudError(defect) ? Effect.fail(defect) : Effect.die(defect))),
  )

/** Lets go of a response's body that MyCal does not read, so its connection is free again. */
export const release = (response: Response): Effect.Effect<void> =>
  // oxlint-disable-next-line mycal/logged-ignore -- MyCal is done with the body: a failure to cancel it changes nothing.
  Effect.ignore(Effect.tryPromise(async () => response.body?.cancel()))

export const DAV = 'DAV:'
export const CALDAV = 'urn:ietf:params:xml:ns:caldav'
export const APPLE = 'http://apple.com/ns/ical/'
export const XML_NS = `xmlns:d="${DAV}" xmlns:c="${CALDAV}" xmlns:a="${APPLE}"`
export const ROOT = 'https://caldav.icloud.com/'

export interface Credentials {
  email: string
  password: string
}

export const invalid = (): BadAnswer =>
  new BadAnswer({ message: 'iCloud returned an incomplete or invalid calendar response.' })
const invalidUrl = (): BadAnswer => new BadAnswer({ message: 'Invalid iCloud CalDAV URL.' })

export function davUrl(base: string, href: string): URL {
  const url = URL.parse(href, base)
  if (
    !href ||
    // oxlint-disable-next-line no-control-regex -- URL parsing can strip these before validation.
    /[\\\u0000-\u0020]|%(?:25)*(?:2f|5c|00)/iu.test(href) ||
    !url ||
    url.protocol !== 'https:' ||
    !/^(?:p\d+-)?caldav\.icloud\.com$/u.test(url.hostname) ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw invalidUrl()
  return url
}

export const collectionPath = (url: URL): string => `${url.pathname.replace(/\/+$/u, '')}/`

export function memberName(collection: URL, member: URL): string {
  const parent = collectionPath(collection)
  const name = member.pathname.slice(parent.length)
  if (member.origin !== collection.origin || !member.pathname.startsWith(parent) || !validName(name)) throw invalid()
  return name
}

export const validName = (name: string): boolean =>
  /^(?:[\w.!~*'()+@,:;=$&-]|%[\da-f]{2})+$/iu.test(name) && name !== '.' && name !== '..'

const REDIRECTS = 6

export function davClient({ email, password }: Credentials, send: typeof fetch = fetch): DavClient {
  const auth = `Basic ${Buffer.from(`${email}:${password}`).toString('base64')}`
  const request = Effect.fn('dav.request')(function* (
    url: URL,
    init: RequestInit,
    discovery: boolean,
    redirects: number,
  ): Effect.fn.Return<DavResponse, DavError> {
    if (redirects >= REDIRECTS) return yield* new BadAnswer({ message: 'Too many iCloud CalDAV redirects.' })
    const target = yield* known(() => davUrl(ROOT, url.href)).pipe(Effect.mapError(() => invalidUrl()))
    const headers = new Headers(init.headers)
    headers.set('Authorization', auth)
    // Interrupting the effect aborts the request too, as does a request that takes too long.
    const response = yield* Effect.tryPromise({
      try: async (stopped) =>
        send(target.href, {
          ...init,
          headers,
          signal: AbortSignal.any([stopped, AbortSignal.timeout(init.method === 'REPORT' ? 60_000 : 20_000)]),
          redirect: 'manual',
          cache: 'no-store',
        }),
      catch: () => new Offline({ message: 'No response from iCloud Calendar.' }),
    })
    if (![301, 302, 303, 307, 308].includes(response.status)) return { url: target, response }
    yield* release(response)
    if (!discovery || init.method !== 'PROPFIND') {
      return yield* new BadAnswer({ message: 'Unexpected iCloud CalDAV redirect.' })
    }
    const next = yield* known(() => davUrl(target.href, response.headers.get('location') ?? '')).pipe(
      Effect.mapError(() => new BadAnswer({ message: 'Invalid iCloud CalDAV redirect.' })),
    )
    return yield* request(next, init, discovery, redirects + 1)
  })
  return (url, init, discovery = false) => request(url, init, discovery, 0)
}

export function requireStatus(response: Response, ...expected: number[]): Effect.Effect<void, ApiError> {
  if (expected.includes(response.status)) return Effect.void
  const message =
    response.status === 401
      ? 'iCloud did not accept the app-specific password.'
      : response.status === 412
        ? 'The iCloud event changed. Refresh it and confirm the action again.'
        : `iCloud Calendar refused the request (HTTP ${response.status}).`
  return release(response).pipe(Effect.andThen(Effect.fail(new ApiError({ status: response.status, message }))))
}

export const children = (node: XmlElement, ns: string, name: string): XmlElement[] =>
  Array.from(node.childNodes).filter(
    (child): child is XmlElement =>
      child.nodeType === 1 && (child as XmlElement).namespaceURI === ns && (child as XmlElement).localName === name,
  )
export const child = (node: XmlElement, ns: string, name: string): XmlElement | undefined => children(node, ns, name)[0]
export const value = (node: XmlElement | undefined): string => node?.textContent ?? ''
export const hrefs = (node: XmlElement | undefined): string[] =>
  node ? children(node, DAV, 'href').map((el) => value(el).trim()) : []

export interface DavRow {
  href: string
  status?: number
  failed: number[]
  prop: (ns: string, name: string) => XmlElement | undefined
}

const statusOf = (node: XmlElement | undefined): number => {
  const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})(?:\s|$)/u.exec(value(node).trim())
  if (!match) throw invalid()
  return Number(match[1])
}
const success = (status: number): boolean => status >= 200 && status < 300

function addProps(props: Map<string, XmlElement>, prop: XmlElement): void {
  for (const element of Array.from(prop.childNodes)) {
    if (element.nodeType !== 1) continue
    const property = element as XmlElement
    const key = propKey(property.namespaceURI, property.localName)
    if (props.has(key)) throw invalid()
    props.set(key, property)
  }
}

/** A response's text, read to its end, and refused when it is longer than `max` bytes. */
export const responseText = (response: Response, max = 24 * 1024 * 1024): Effect.Effect<string, DavError> => {
  const { body } = response
  if (!body) return Effect.succeed('')
  return Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.gen(function* () {
        const decoder = new TextDecoder('utf-8', { fatal: true })
        const parts: string[] = []
        let bytes = 0
        // A stream is read in order, one part after the other.
        for (;;) {
          const next = yield* Effect.tryPromise({
            try: async () => reader.read(),
            catch: () => new Offline({ message: 'The iCloud response was interrupted.' }),
          })
          if (next.done) break
          bytes += next.value.byteLength
          if (bytes > max) return yield* invalid()
          parts.push(yield* Effect.try({ try: () => decoder.decode(next.value, { stream: true }), catch: invalid }))
        }
        parts.push(yield* Effect.try({ try: () => decoder.decode(), catch: invalid }))
        return parts.join('')
      }),
    // oxlint-disable-next-line mycal/logged-ignore -- MyCal is done with the body: a failure to cancel it changes nothing.
    (reader) => Effect.ignore(Effect.tryPromise(async () => reader.cancel())),
  ).pipe(Effect.withSpan('dav.responseText'))
}

const propKey = (ns: string | null, name: string | null): string => `${ns}|${name}`

export const multistatus = (response: Response): Effect.Effect<DavRow[], ICloudError> =>
  davReport(response).pipe(Effect.map(({ rows }) => rows))

/** The rows of a multi-status answer, and its sync token when it has one. */
export const davReport = (
  response: Response,
): Effect.Effect<{ rows: DavRow[]; token: string | undefined }, ICloudError> =>
  requireStatus(response, 207).pipe(
    Effect.andThen(responseText(response)),
    Effect.flatMap((xml) => known(() => readReport(xml))),
  )

function readReport(xml: string): { rows: DavRow[]; token: string | undefined } {
  // Strip CDATA payloads before checking for DOCTYPE/ENTITY so HTML event descriptions inside CDATA are allowed.
  const withoutCdata = xml.replaceAll(/<!\[CDATA\[[\s\S]*?\]\]>/gu, '')
  if (/<!\s*(?:DOCTYPE|ENTITY)/iu.test(withoutCdata)) throw invalid()
  let malformed = false
  const document = new DOMParser({
    errorHandler: () => {
      malformed = true
    },
  }).parseFromString(xml, 'text/xml')
  const root = document.documentElement
  if (
    malformed ||
    root === null ||
    root.namespaceURI !== DAV ||
    root.localName !== 'multistatus' ||
    child(root, DAV, 'error')
  )
    throw invalid()
  const tokens = children(root, DAV, 'sync-token')
  if (tokens.length > 1) throw invalid()
  const rows = children(root, DAV, 'response').map((row): DavRow => {
    const [href, ...extra] = hrefs(row)
    const status = child(row, DAV, 'status')
    const props = new Map<string, XmlElement>()
    const failed: number[] = []
    if (href === undefined || href === '' || extra.length > 0 || child(row, DAV, 'error')) throw invalid()
    for (const group of children(row, DAV, 'propstat')) {
      const code = statusOf(child(group, DAV, 'status'))
      const prop = child(group, DAV, 'prop')
      if (!prop) throw invalid()
      if (!success(code)) {
        failed.push(code)
        continue
      }
      addProps(props, prop)
    }
    return {
      href,
      status: status ? statusOf(status) : undefined,
      failed,
      prop: (ns, name) => props.get(propKey(ns, name)),
    }
  })
  return { rows, token: value(tokens[0]).trim() || undefined }
}

export const propfind = (
  client: DavClient,
  url: URL,
  properties: string,
  depth: 0 | 1,
): Effect.Effect<DavResponse, DavError> =>
  client(
    url,
    {
      method: 'PROPFIND',
      headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' },
      body: `<d:propfind ${XML_NS}><d:prop>${properties}</d:prop></d:propfind>`,
    },
    true,
  )
