import { createHash } from 'node:crypto'

import { Effect, Option } from 'effect'

import type { RemoteCalendar } from '../types'
import {
  APPLE,
  CALDAV,
  DAV,
  ROOT as root,
  child,
  children,
  collectionPath,
  davUrl,
  hrefs,
  invalid,
  known,
  memberName,
  multistatus,
  propfind,
  value,
  release,
  type DavClient,
  type DavRow,
  type ICloudError,
} from './dav'

/** Where the account's principal is: asked at the well-known address, or at the root when there is none. */
export const requestPrincipal = (
  client: DavClient,
): Effect.Effect<{ url: string; response: Response }, ICloudError> => {
  const request = (url: URL): ReturnType<DavClient> => propfind(client, url, '<d:current-user-principal/>', 0)
  return Effect.gen(function* () {
    const first = yield* request(new URL('.well-known/caldav', root))
    const result =
      first.response.status === 404 || first.response.status === 405
        ? yield* release(first.response).pipe(Effect.andThen(request(new URL(root))))
        : first
    return { url: result.url.href, response: result.response }
  }).pipe(Effect.withSpan('discovery.requestPrincipal'))
}

const stableId = (path: string): string => createHash('sha256').update(path).digest('base64url')
const principalPath = (url: URL): string => collectionPath(url)

export interface Principal {
  id: string
  home: URL
  addresses: Set<string>
  inbox?: URL
  outbox?: URL
}

export interface Collection {
  calendar: RemoteCalendar
  url: URL
  edit: boolean
  remove: boolean
  own: boolean
}

const urlOf = Option.liftThrowable(davUrl)

/** The key a calendar user's address is matched by: a mail address, or the principal it points to. */
export function addressKey(address: string, base: URL): string | undefined {
  if (/^mailto:[^\s<>@,;]+@[^\s<>@,;]+$/iu.test(address)) return address.toLowerCase()
  if (!address.startsWith('/') && !address.startsWith('https://')) return undefined
  return Option.getOrUndefined(Option.map(urlOf(base.href, address), (url) => `principal:${principalPath(url)}`))
}

const rowAt = (base: URL, rows: DavRow[]): DavRow => {
  const matching = rows.filter((row) => {
    const url = davUrl(base.href, row.href)
    return url.origin === base.origin && collectionPath(url) === collectionPath(base)
  })
  const row = matching[0]
  if (matching.length !== 1 || !row || row.status !== undefined) throw invalid()
  return row
}

/** The one principal the first answer names. */
function principalAt(url: string, rows: DavRow[]): URL {
  const urls = new Set(
    rows.flatMap((row) => {
      if (row.status !== undefined) throw invalid()
      return hrefs(row.prop(DAV, 'current-user-principal')).map((href) => davUrl(url, href).href)
    }),
  )
  const [principal] = urls
  if (urls.size !== 1 || principal === undefined || new URL(principal).pathname === '/') throw invalid()
  return new URL(principal)
}

/** The principal's calendars, mailboxes and addresses, from its own answer. */
function principalFrom(at: URL, principal: URL, rows: DavRow[]): Principal {
  const row = rowAt(at, rows)
  const resolve = (name: string): URL | undefined => {
    const [href, ...extra] = hrefs(row.prop(CALDAV, name))
    if (extra.length > 0) throw invalid()
    return href === undefined ? undefined : davUrl(at.href, href)
  }
  // A shard can change. The principal path, rather than the sign-in alias, names the account.
  if (principalPath(at) !== principalPath(principal)) throw invalid()
  const home = resolve('calendar-home-set')
  if (!home) throw invalid()
  const addresses = new Set<string>()
  for (const href of hrefs(row.prop(CALDAV, 'calendar-user-address-set'))) {
    const key = addressKey(href, at)
    if (key !== undefined) addresses.add(key)
  }
  addresses.add(`principal:${principalPath(at)}`)
  return {
    id: stableId(principalPath(at)),
    home,
    addresses,
    inbox: resolve('schedule-inbox-URL'),
    outbox: resolve('schedule-outbox-URL'),
  }
}

export const discoverPrincipal = Effect.fn('discovery.discoverPrincipal')(function* (
  client: DavClient,
): Effect.fn.Return<Principal, ICloudError> {
  const first = yield* requestPrincipal(client)
  const rows = yield* multistatus(first.response)
  const principal = yield* known(() => principalAt(first.url, rows))
  const result = yield* propfind(
    client,
    principal,
    '<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-inbox-URL/><c:schedule-outbox-URL/>',
    0,
  )
  const found = yield* multistatus(result.response)
  return yield* known(() => principalFrom(result.url, principal, found))
})

export const discoverCollections = Effect.fn('discovery.discoverCollections')(function* (
  client: DavClient,
  principal: Principal,
): Effect.fn.Return<Collection[], ICloudError> {
  const { url, response } = yield* propfind(
    client,
    principal.home,
    '<d:resourcetype/><d:displayname/><d:owner/><d:current-user-privilege-set/><d:supported-report-set/>' +
      '<c:supported-calendar-component-set/><a:calendar-color/>',
    1,
  )
  const rows = yield* multistatus(response)
  return yield* known(() => collectionsFrom(url, rows, principal))
})

/** The calendars of events in the home's answer, each with what the user may do in it. */
function collectionsFrom(url: URL, rows: DavRow[], principal: Principal): Collection[] {
  rowAt(url, rows)
  const found = new Map<string, Collection>()
  for (const row of rows) {
    if (row.status !== undefined) throw invalid()
    const type = row.prop(DAV, 'resourcetype')
    if (!type) throw invalid()
    if (!child(type, CALDAV, 'calendar')) continue
    const components = row.prop(CALDAV, 'supported-calendar-component-set')
    if (components && !children(components, CALDAV, 'comp').some((el) => el.getAttribute('name') === 'VEVENT')) continue
    const target = davUrl(url.href, row.href)
    if (
      [principal.inbox, principal.outbox].some(
        (box) => box !== undefined && collectionPath(box) === collectionPath(target),
      )
    )
      continue
    const segment = memberName(url, new URL(target.href.replace(/\/+$/u, '')))
    const id = stableId(`${collectionPath(url)}${segment}`)
    if (found.has(id)) throw invalid()
    const privileges = row.prop(DAV, 'current-user-privilege-set')
    const allowed = (ns: string, name: string): boolean =>
      !!privileges && children(privileges, DAV, 'privilege').some((el) => child(el, ns, name) ?? child(el, DAV, 'all'))
    const can = (name: string): boolean => allowed(DAV, name) || allowed(DAV, 'write')
    const owners = hrefs(row.prop(DAV, 'owner'))
    const own = owners.length === 1 && stableId(principalPath(davUrl(url.href, owners[0] ?? ''))) === principal.id
    const color = value(row.prop(APPLE, 'calendar-color')).trim()
    const reports = row.prop(DAV, 'supported-report-set')
    const syncCollection =
      reports !== undefined &&
      children(reports, DAV, 'supported-report').some((entry) => {
        const report = child(entry, DAV, 'report')
        return report !== undefined && child(report, DAV, 'sync-collection') !== undefined
      })
    found.set(id, {
      calendar: {
        id,
        title: value(row.prop(DAV, 'displayname')).trim() || 'iCloud Calendar',
        writable: can('bind'),
        syncCollection,
        color: /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu.test(color) ? color.slice(0, 7) : undefined,
      },
      url: target,
      own,
      edit: can('write-content'),
      remove: can('unbind'),
    })
  }
  return [...found.values()]
}
