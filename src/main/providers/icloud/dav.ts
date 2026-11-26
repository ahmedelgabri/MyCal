import { AsyncLocalStorage } from 'node:async_hooks'

import { DOMParser } from '@xmldom/xmldom'

import { ApiError, BadAnswer, Offline } from '../../../shared/errors'

type XmlElement = ReturnType<DOMParser['parseFromString']>['documentElement']
interface DavResponse {
  url: URL
  response: Response
}
export type DavClient = (url: URL, init: RequestInit, discovery?: boolean) => Promise<DavResponse>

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
    throw new BadAnswer({ message: 'Invalid iCloud CalDAV URL.' })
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

const requestSignals = new AsyncLocalStorage<AbortSignal>()

export const withDavSignal = async <A>(signal: AbortSignal, run: () => Promise<A>): Promise<A> =>
  requestSignals.run(signal, run)

export function davClient({ email, password }: Credentials, send: typeof fetch = fetch): DavClient {
  const auth = `Basic ${Buffer.from(`${email}:${password}`).toString('base64')}`
  return async (url, init, discovery = false) => {
    let next = url
    const stopped = requestSignals.getStore()
    const timeout = AbortSignal.timeout(init.method === 'REPORT' ? 60_000 : 20_000)
    const signal = stopped ? AbortSignal.any([stopped, timeout]) : timeout
    for (let attempt = 0; attempt < 6; attempt += 1) {
      stopped?.throwIfAborted()
      const target = davUrl(ROOT, next.href)
      const headers = new Headers(init.headers)
      headers.set('Authorization', auth)
      let response: Response
      try {
        // oxlint-disable-next-line no-await-in-loop -- Each redirect depends on the previous response.
        response = await send(target.href, { ...init, headers, signal, redirect: 'manual', cache: 'no-store' })
      } catch {
        stopped?.throwIfAborted()
        throw new Offline({ message: 'No response from iCloud Calendar.' })
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) return { url: target, response }
      // oxlint-disable-next-line no-await-in-loop -- Release the response before following its redirect.
      await response.body?.cancel().catch(() => null)
      if (!discovery || init.method !== 'PROPFIND')
        throw new BadAnswer({ message: 'Unexpected iCloud CalDAV redirect.' })
      try {
        next = davUrl(target.href, response.headers.get('location') ?? '')
      } catch {
        throw new BadAnswer({ message: 'Invalid iCloud CalDAV redirect.' })
      }
    }
    throw new BadAnswer({ message: 'Too many iCloud CalDAV redirects.' })
  }
}

export function requireStatus(response: Response, ...expected: number[]): void {
  if (expected.includes(response.status)) return
  void response.body?.cancel().catch(() => null)
  const message =
    response.status === 401
      ? 'iCloud did not accept the app-specific password.'
      : response.status === 412
        ? 'The iCloud event changed. Refresh it and confirm the action again.'
        : `iCloud Calendar refused the request (HTTP ${response.status}).`
  throw new ApiError({ status: response.status, message })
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

export async function responseText(response: Response, max = 24 * 1024 * 1024): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  let bytes = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const parts: string[] = []
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- A stream must be read in order.
      const next = await reader.read().catch(() => {
        throw new Offline({ message: 'The iCloud response was interrupted.' })
      })
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > max) throw invalid()
      parts.push(decoder.decode(next.value, { stream: true }))
    }
    parts.push(decoder.decode())
    return parts.join('')
  } finally {
    await reader.cancel().catch(() => null)
  }
}

const propKey = (ns: string | null, name: string | null): string => `${ns}|${name}`

export async function multistatus(response: Response): Promise<DavRow[]> {
  return (await davReport(response)).rows
}

export async function davReport(response: Response): Promise<{ rows: DavRow[]; token: string | undefined }> {
  requireStatus(response, 207)
  const xml = await responseText(response)
  if (/<!\s*(?:DOCTYPE|ENTITY)/iu.test(xml)) throw invalid()
  let malformed = false
  const document = new DOMParser({
    errorHandler: (): void => {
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
      for (const element of Array.from(prop.childNodes)) {
        if (element.nodeType !== 1) continue
        const property = element as XmlElement
        const key = propKey(property.namespaceURI, property.localName)
        if (props.has(key)) throw invalid()
        props.set(key, property)
      }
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

export const propfind = async (client: DavClient, url: URL, properties: string, depth: 0 | 1): Promise<DavResponse> =>
  client(
    url,
    {
      method: 'PROPFIND',
      headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' },
      body: `<d:propfind ${XML_NS}><d:prop>${properties}</d:prop></d:propfind>`,
    },
    true,
  )
