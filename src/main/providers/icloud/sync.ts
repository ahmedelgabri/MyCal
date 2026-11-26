import { BadAnswer } from '../../../shared/errors'
import {
  DAV,
  XML_NS,
  davReport,
  davUrl,
  invalid,
  memberName,
  multistatus,
  propfind,
  value,
  type DavClient,
  type DavRow,
} from './dav'

const xmlText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const unavailable = (status: number): boolean => [400, 403, 404, 405, 409, 410, 501, 507].includes(status)

export async function collectionToken(client: DavClient, calendar: URL): Promise<string | null> {
  const { response, url } = await propfind(client, calendar, '<d:sync-token/>', 0)
  if (unavailable(response.status)) {
    await response.body?.cancel()
    return null
  }
  const [row, ...extra] = await multistatus(response)
  if (
    !row ||
    extra.length > 0 ||
    row.status !== undefined ||
    davUrl(url.href, row.href).href.replace(/\/$/u, '') !== calendar.href.replace(/\/$/u, '')
  )
    throw invalid()
  return value(row.prop(DAV, 'sync-token')).trim() || null
}

interface Delta {
  token: string
  names: string[]
  bodies: DavRow[]
}

export async function collectionDelta(client: DavClient, calendar: URL, since: string): Promise<Delta | null> {
  try {
    return await readDelta(client, calendar, since)
  } catch (error) {
    if (error instanceof BadAnswer) return null
    throw error
  }
}

async function readDelta(client: DavClient, calendar: URL, since: string): Promise<Delta | null> {
  const report = async (body: string): Promise<Response> => {
    const { response } = await client(calendar, {
      method: 'REPORT',
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body,
    })
    return response
  }
  const response = await report(
    `<d:sync-collection ${XML_NS}><d:sync-token>${xmlText(since)}</d:sync-token><d:sync-level>1</d:sync-level>` +
      '<d:prop><d:getetag/></d:prop></d:sync-collection>',
  )
  if (unavailable(response.status)) {
    await response.body?.cancel()
    return null
  }
  const { rows, token } = await davReport(response)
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
  // A large valid delta is cheaper to replace with a bounded range after obtaining a new baseline token.
  if (changed.size > 512) return null
  const bodies =
    changed.size === 0
      ? []
      : await multistatus(
          await report(
            `<c:calendar-multiget ${XML_NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs.join('')}</c:calendar-multiget>`,
          ),
        )
  for (const row of bodies) {
    if (row.status !== undefined || row.failed.length > 0) return null
    const name = memberName(calendar, davUrl(calendar.href, row.href))
    if (!changed.delete(name)) throw invalid()
  }
  if (changed.size > 0) throw invalid()
  return { token, names: [...names], bodies }
}
