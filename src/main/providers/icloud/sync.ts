import { Effect } from 'effect'

import {
  DAV,
  XML_NS,
  davReport,
  davUrl,
  invalid,
  known,
  memberName,
  multistatus,
  propfind,
  release,
  value,
  type DavClient,
  type DavRow,
  type ICloudError,
} from './dav'

const xmlText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const unavailable = (status: number): boolean => [400, 403, 404, 405, 409, 410, 501, 507].includes(status)

/** The calendar's sync token, or null when iCloud does not keep one for it. */
export const collectionToken = Effect.fn('sync.collectionToken')(function* (
  client: DavClient,
  calendar: URL,
): Effect.fn.Return<string | null, ICloudError> {
  const { response, url } = yield* propfind(client, calendar, '<d:sync-token/>', 0)
  if (unavailable(response.status)) return yield* release(response).pipe(Effect.as(null))
  const rows = yield* multistatus(response)
  return yield* known(() => {
    const [row, ...extra] = rows
    if (
      !row ||
      extra.length > 0 ||
      row.status !== undefined ||
      davUrl(url.href, row.href).href.replace(/\/$/u, '') !== calendar.href.replace(/\/$/u, '')
    )
      throw invalid()
    return value(row.prop(DAV, 'sync-token')).trim() || null
  })
})

interface Delta {
  token: string
  names: string[]
  bodies: DavRow[]
}

/** What changed in the calendar since the token, or null when MyCal must read it in full again. */
export const collectionDelta = (
  client: DavClient,
  calendar: URL,
  since: string,
): Effect.Effect<Delta | null, ICloudError> =>
  readDelta(client, calendar, since).pipe(Effect.catchTag('BadAnswer', () => Effect.succeed(null)))

/** The members a delta names: those removed, and those changed, which are to be read again. */
function deltaMembers(
  calendar: URL,
  rows: DavRow[],
  since: string,
  token: string | undefined,
): { token: string; names: string[]; changed: Set<string>; hrefs: string[] } {
  if (token === undefined || (rows.length > 0 && token === since)) throw invalid()
  const changed = new Set<string>()
  const names = new Set<string>()
  const hrefs: string[] = []
  for (const row of rows) {
    const url = davUrl(calendar.href, row.href)
    const name = memberName(calendar, url)
    if (names.has(name) || row.failed.length > 0) throw invalid()
    names.add(name)
    if (row.status === 404) continue
    if (row.status !== undefined || !value(row.prop(DAV, 'getetag')).trim()) throw invalid()
    changed.add(name)
    hrefs.push(`<d:href>${xmlText(url.pathname)}</d:href>`)
  }
  return { token, names: [...names], changed, hrefs }
}

/** Whether the bodies read are exactly the changed members; false when iCloud could not give one of them. */
function bodiesMatch(calendar: URL, bodies: DavRow[], changed: Set<string>): boolean {
  const left = new Set(changed)
  for (const row of bodies) {
    if (row.status !== undefined || row.failed.length > 0) return false
    const name = memberName(calendar, davUrl(calendar.href, row.href))
    if (!left.delete(name)) throw invalid()
  }
  if (left.size > 0) throw invalid()
  return true
}

const readDelta = (client: DavClient, calendar: URL, since: string): Effect.Effect<Delta | null, ICloudError> => {
  const report = (depth: '0' | '1', body: string): Effect.Effect<Response, ICloudError> =>
    client(calendar, {
      method: 'REPORT',
      headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' },
      body,
    }).pipe(Effect.map(({ response }) => response))
  return Effect.gen(function* () {
    // RFC 6578 §3.2 requires Depth: 0 on sync-collection; <d:sync-level> carries the depth.
    const response = yield* report(
      '0',
      `<d:sync-collection ${XML_NS}><d:sync-token>${xmlText(since)}</d:sync-token><d:sync-level>1</d:sync-level>` +
        '<d:prop><d:getetag/></d:prop></d:sync-collection>',
    )
    if (unavailable(response.status)) return yield* release(response).pipe(Effect.as(null))
    const { rows, token } = yield* davReport(response)
    const delta = yield* known(() => deltaMembers(calendar, rows, since, token))
    // A large valid delta is cheaper to replace with a bounded range after obtaining a new baseline token.
    if (delta.changed.size > 512) return null
    const bodies =
      delta.changed.size === 0
        ? []
        : yield* report(
            '1',
            `<c:calendar-multiget ${XML_NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${delta.hrefs.join('')}</c:calendar-multiget>`,
          ).pipe(Effect.flatMap(multistatus))
    if (!(yield* known(() => bodiesMatch(calendar, bodies, delta.changed)))) return null
    return { token: delta.token, names: delta.names, bodies }
  }).pipe(Effect.withSpan('sync.readDelta'))
}
