import { createHash, randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import { ApiError, BadAnswer, NotSupported, Offline } from '../../../shared/errors'
import type {
  CalendarEvent,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  ImportedEvent,
  InviteReply,
} from '../../../shared/types'
import { isCancelled } from '../../feeds/ics'
import type { FetchedEvents, RemoteCalendar, RequestError, TimeRange } from '../types'
import { addOrganizer, confirmsReply, exclude, newResource, patch, patchReply } from './changes'
import {
  CALDAV,
  DAV,
  XML_NS,
  child,
  children,
  collectionPath,
  davClient,
  davUrl,
  invalid,
  memberName,
  multistatus,
  propfind,
  requireStatus,
  responseText,
  value,
  withDavSignal,
  type Credentials,
  type DavRow,
} from './dav'
import { discoverCollections, discoverPrincipal, type Collection } from './discovery'
import {
  eventTimes,
  inRange,
  organizerOf,
  originalTime,
  owned,
  project,
  readResource,
  readShown,
  repeatOf,
  recurrenceKey,
  replyAttendee,
  scheduled,
  serverAgent,
  splitEventId,
  strong,
  unsupported,
  type MeetingAccess,
  type Resource,
} from './resource'
import { collectionDelta, collectionToken } from './sync'

export const requestICloud = <A>(run: () => Promise<A>): Effect.Effect<A, RequestError> =>
  Effect.tryPromise({ try: async (signal) => withDavSignal(signal, run), catch: (error) => error }).pipe(
    Effect.catch((error) =>
      error instanceof ApiError ||
      error instanceof BadAnswer ||
      error instanceof Offline ||
      error instanceof NotSupported
        ? Effect.fail(error)
        : Effect.die(new Error('Unexpected iCloud provider failure.', { cause: error })),
    ),
  )

const noScheduling: MeetingAccess = { organize: false, reply: false }
const davTime = (time: Date): string => time.toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
const fingerprint = (data: string): string => createHash('sha256').update(data).digest('hex')
const resourceName = (uid: string): string => `${fingerprint(uid)}.ics`
const blockMarker = 'x-mycal-block'
const shortRange = (): TimeRange => ({ start: new Date(), end: new Date(Date.now() + 7 * 86_400_000) })
const conflict = (): ApiError =>
  new ApiError({ status: 412, message: 'The iCloud event changed. Refresh it and confirm the action again.' })
const unknownWrite = (): ApiError =>
  new ApiError({
    status: 0,
    message: 'iCloud may have applied this change. Refresh and check the calendar before trying again.',
  })

interface ReadResource {
  resource: Resource
  tag: string | null
}
interface WriteResource {
  resource: Resource
  tag: string
  url: URL
  key?: string
}

export type OrdinaryMutation = { uid: string } & (
  | { kind: 'create'; fields: EventFields }
  | { kind: 'update'; change: EventChange }
  | { kind: 'delete'; id: string; revision?: string }
)

function ordinaryName(mutation: OrdinaryMutation): string {
  if (mutation.uid === '') throw conflict()
  if (mutation.kind === 'create') return resourceName(mutation.uid)
  const { name, key } = splitEventId(mutation.kind === 'update' ? mutation.change.id : mutation.id)
  if (key !== undefined) throw unsupported('Repeating iCloud events need a connection to change.')
  return name
}

function requireOrdinaryFields(mutation: OrdinaryMutation): void {
  if (mutation.kind === 'delete') return
  const fields = mutation.kind === 'create' ? mutation.fields : mutation.change.fields
  if ((fields.guests?.length ?? 0) > 0 || fields.notifyGuests === true || fields.repeat || fields.special) {
    throw unsupported('Only single events without guests can wait for a connection to iCloud.')
  }
}

/** The write did not reach the calendar for certain, so the queue may send it again under its condition. */
export class ICloudWriteNotApplied extends ApiError {}

type Attempt = { digest: string | null }
interface PreparedMutation {
  attempt?: Attempt
  run: () => Promise<CalendarEvent | null>
}

export interface ICloudClient {
  principalId: string
  list: () => Promise<RemoteCalendar[]>
  verify: () => Promise<RemoteCalendar[]>
  read: (calendarId: string, sourceId: string, range: TimeRange) => Promise<FetchedEvents>
  sync: (
    calendarId: string,
    sourceId: string,
    range: TimeRange,
    since: string,
  ) => Promise<({ token: string; names: string[] } & FetchedEvents) | null>
  syncToken: (calendarId: string) => Promise<string | null>
  create: (
    calendarId: string,
    sourceId: string,
    fields: EventFields,
    imported?: ImportedEvent,
    keepUid?: boolean,
    block?: boolean,
  ) => Promise<CalendarEvent>
  prepareOrdinary: (
    calendarId: string,
    sourceId: string,
    mutation: OrdinaryMutation,
    attempted?: Attempt,
  ) => Promise<PreparedMutation>
  blockRevision: (calendarId: string, id: string) => Promise<string>
  repeat: (calendarId: string, id: string) => Promise<CurrentRepeat>
  update: (calendarId: string, change: EventChange) => Promise<void>
  delete: (calendarId: string, eventId: string, scope: EditScope, notify?: boolean, revision?: string) => Promise<void>
  move: (calendarId: string, id: string, targetId: string, revision?: string) => Promise<void>
  respond: (
    calendarId: string,
    eventId: string,
    reply: InviteReply,
    scope: EditScope,
    note?: string,
    revision?: string,
  ) => Promise<void>
}

function member(calendar: Collection, name: string): URL {
  const url = davUrl(calendar.url.origin, `${collectionPath(calendar.url)}${name}`)
  if (memberName(calendar.url, url) !== name) throw invalid()
  return url
}

export async function openICloud(
  credentials: Credentials,
  expectedPrincipal?: string,
  send: typeof fetch = fetch,
): Promise<ICloudClient> {
  const client = davClient(credentials, send)
  const principal = await discoverPrincipal(client)
  if (expectedPrincipal !== undefined && expectedPrincipal !== principal.id)
    throw unsupported('Sign in to the same iCloud account to reconnect it.')
  let collections = new Map<string, Collection>()

  async function list(): Promise<RemoteCalendar[]> {
    const found = await loadCollections()
    return Promise.all(
      found.map(async (item) => {
        const permissions = await access(item)
        return {
          ...item.calendar,
          canInvite: item.calendar.writable && permissions.organize,
          canMove: item.calendar.writable,
        }
      }),
    )
  }

  async function loadCollections(): Promise<Collection[]> {
    const found = await discoverCollections(client, principal)
    collections = new Map(found.map((item) => [item.calendar.id, item]))
    return found
  }

  async function collection(calendarId: string, fresh = false): Promise<Collection> {
    if (fresh || !collections.has(calendarId)) await loadCollections()
    const found = collections.get(calendarId)
    if (!found) throw unsupported('This iCloud calendar is no longer available.')
    return found
  }

  async function options(calendar: Collection): Promise<{ move: boolean; autoSchedule: boolean }> {
    const { response } = await client(calendar.url, { method: 'OPTIONS' })
    if (response.status === 401) requireStatus(response, 200)
    const has = (header: string, token: string): boolean =>
      response.ok && (response.headers.get(header) ?? '').split(',').some((flag) => flag.trim() === token)
    const result = { move: has('Allow', 'MOVE'), autoSchedule: has('DAV', 'calendar-auto-schedule') }
    await response.body?.cancel()
    return result
  }

  async function access(calendar: Collection): Promise<MeetingAccess> {
    if (!calendar.own && !calendar.remove) return noScheduling
    const { move, autoSchedule } = await options(calendar)
    const withoutScheduling = { ...noScheduling, move }
    if (!autoSchedule || !calendar.own || !principal.outbox) return withoutScheduling
    const result = await propfind(client, principal.outbox, '<d:current-user-privilege-set/>', 0)
    if ([403, 404, 405, 501].includes(result.response.status)) {
      await result.response.body?.cancel()
      return withoutScheduling
    }
    const rows = await multistatus(result.response)
    const row = rows.find(
      (item) => davUrl(result.url.href, item.href).href === result.url.href && item.status === undefined,
    )
    const set = row?.prop(DAV, 'current-user-privilege-set')
    const privileges = set ? children(set, DAV, 'privilege') : []
    const can = (name: string): boolean =>
      privileges.some((el) => child(el, CALDAV, name) ?? child(el, CALDAV, 'schedule-send') ?? child(el, DAV, 'all'))
    return {
      organize:
        can('schedule-send-invite') && [...principal.addresses].some((address) => address.startsWith('mailto:')),
      reply: can('schedule-send-reply'),
      move,
    }
  }

  async function get(url: URL): Promise<ReadResource | null> {
    const { response } = await client(url, { method: 'GET', headers: { Accept: 'text/calendar' } })
    if (response.status === 404) {
      await response.body?.cancel()
      return null
    }
    requireStatus(response, 200)
    return { resource: readResource(await responseText(response, 4 * 1024 * 1024)), tag: response.headers.get('ETag') }
  }

  async function read(calendarId: string, sourceId: string, range: TimeRange): Promise<FetchedEvents> {
    const calendar = await collection(calendarId)
    const permissions = await access(calendar)
    const { response } = await client(calendar.url, {
      method: 'REPORT',
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body:
        `<c:calendar-query ${XML_NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>` +
        '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
        `<c:time-range start="${davTime(range.start)}" end="${davTime(range.end)}"/>` +
        '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>',
    })
    return projectRows(await multistatus(response), calendar, sourceId, range, permissions)
  }

  function projectRows(
    rows: DavRow[],
    calendar: Collection,
    sourceId: string,
    range: TimeRange,
    permissions: MeetingAccess,
  ): FetchedEvents {
    const unreadable: string[] = []
    const names = new Set<string>()
    const events: CalendarEvent[] = []
    for (const row of rows) {
      if (row.status !== undefined || row.failed.length > 0) throw invalid()
      const name = memberName(calendar.url, davUrl(calendar.url.href, row.href))
      if (names.has(name)) throw invalid()
      names.add(name)
      const data = value(row.prop(CALDAV, 'calendar-data'))
      const tag = value(row.prop(DAV, 'getetag')).trim()
      if (!data || !tag) throw invalid()
      try {
        const projected: CalendarEvent[] = []
        for (const { resource, key: own } of readShown(data)) {
          inRange(resource, range, (item, times, key) => {
            const revision = resource.master.isRecurrenceException() ? null : tag
            projected.push(
              project(resource, item, times, name, sourceId, calendar, principal, revision, permissions, key ?? own),
            )
          })
        }
        events.push(...projected)
      } catch (error) {
        if (!(error instanceof BadAnswer)) throw error
        unreadable.push(name)
      }
    }
    return { events, ...(unreadable.length > 0 ? { unreadable } : {}) }
  }

  async function current(calendar: Collection, id: string, revision?: string): Promise<WriteResource> {
    if (revision === undefined || !strong(revision)) throw conflict()
    const { name, key } = splitEventId(id)
    const url = member(calendar, name)
    const existing = await get(url)
    if (!existing || existing.tag !== revision) throw conflict()
    const { resource } = existing
    if (isCancelled(resource.master) || resource.master.isRecurring() !== (key !== undefined)) throw conflict()
    if (key !== undefined) originalTime(resource, key)
    return { resource, tag: revision, url, key }
  }

  async function write(
    url: URL,
    method: 'PUT' | 'DELETE' | 'MOVE',
    headers: Record<string, string>,
    body?: string,
  ): Promise<boolean> {
    try {
      const { response } = await client(url, { method, headers, body })
      const expected = method === 'DELETE' ? [200, 204] : [200, 201, 204]
      if (response.status >= 500 || response.status === 408 || (response.ok && !expected.includes(response.status))) {
        await response.body?.cancel()
        return false
      }
      requireStatus(response, ...expected)
      await response.body?.cancel().catch(() => null)
      return true
    } catch (error) {
      if (error instanceof Offline || error instanceof BadAnswer) return false
      throw error
    }
  }

  async function readBack(url: URL): Promise<ReadResource | null> {
    try {
      return await get(url)
    } catch {
      throw unknownWrite()
    }
  }

  async function replace({ resource, url, tag }: WriteResource, confirm?: (after: Resource) => boolean): Promise<void> {
    const body = resource.root.toString()
    const ok = await write(url, 'PUT', { 'If-Match': tag, 'Content-Type': 'text/calendar; charset=utf-8' }, body)
    const latest = await readBack(url)
    if (
      !latest ||
      latest.resource.master.uid !== resource.master.uid ||
      (!ok && latest.resource.root.toString() !== body) ||
      (confirm && !confirm(latest.resource))
    ) {
      throw unknownWrite()
    }
  }

  async function putNew(url: URL, resource: Resource, keepUid: boolean): Promise<ReadResource> {
    const body = resource.root.toString()
    let confirmed: boolean
    try {
      confirmed = await write(
        url,
        'PUT',
        { 'If-None-Match': '*', 'Content-Type': 'text/calendar; charset=utf-8' },
        body,
      )
    } catch (error) {
      if (!(keepUid && error instanceof ApiError && error.status === 412)) throw error
      const existing = await get(url)
      if (!existing || existing.resource.master.uid !== resource.master.uid || scheduled(existing.resource)) throw error
      return existing
    }
    const fresh = await readBack(url)
    if (
      !fresh ||
      fresh.resource.master.uid !== resource.master.uid ||
      (!confirmed && fresh.resource.root.toString() !== body)
    ) {
      throw unknownWrite()
    }
    return fresh
  }

  async function create(
    calendarId: string,
    sourceId: string,
    fields: EventFields,
    imported?: ImportedEvent,
    keepUid = false,
    block = false,
  ): Promise<CalendarEvent> {
    const calendar = await collection(calendarId, true)
    if (!calendar.calendar.writable) throw unsupported('This iCloud calendar does not allow adding events.')
    const permissions = await access(calendar)
    if ((fields.guests?.length ?? 0) > 0 && fields.repeat) {
      throw unsupported('iCloud meetings with guests cannot repeat in MyCal.')
    }
    if ((fields.guests?.length ?? 0) > 0 && (!permissions.organize || fields.notifyGuests !== true)) {
      throw unsupported('This iCloud calendar cannot send these invitations from MyCal.')
    }
    const uid = keepUid && imported ? imported.uid : randomUUID()
    if (!uid || /[\r\n]/u.test(uid)) throw invalid()
    const name = resourceName(uid)
    const resource = newResource(fields, uid, principal, imported)
    if (block) resource.master.component.addPropertyWithValue(blockMarker, '1')
    const fresh = await putNew(member(calendar, name), resource, keepUid)
    const item = fresh.resource.master
    const key = item.isRecurring() ? recurrenceKey(item.startDate) : undefined
    return project(
      fresh.resource,
      item,
      eventTimes(item),
      name,
      sourceId,
      calendar,
      principal,
      fresh.tag,
      permissions,
      key,
    )
  }

  async function organizer(
    calendar: Collection,
    resource: Resource,
    notify: boolean | undefined,
    adding = false,
  ): Promise<void> {
    if (!scheduled(resource) && !adding) return
    const permissions = await access(calendar)
    const who = organizerOf(resource.master)
    if (
      !permissions.organize ||
      notify !== true ||
      resource.master.isRecurring() ||
      (scheduled(resource) && (!who || !owned(who, principal) || !serverAgent(who)))
    ) {
      throw unsupported('This iCloud meeting cannot be changed by this account in MyCal.')
    }
  }

  async function prepareOrdinary(
    calendarId: string,
    sourceId: string,
    mutation: OrdinaryMutation,
    attempted?: Attempt,
  ): Promise<PreparedMutation> {
    const { kind, uid } = mutation
    requireOrdinaryFields(mutation)
    const name = ordinaryName(mutation)
    const calendar = await collection(calendarId, true)
    const url = member(calendar, name)
    const ordinary = (resource: Resource): boolean =>
      resource.master.uid === uid &&
      !isCancelled(resource.master) &&
      !resource.master.isRecurring() &&
      !['exdate', 'exrule', blockMarker].some((property) => resource.master.component.hasProperty(property)) &&
      !scheduled(resource)
    const eventOf = ({ resource, tag }: ReadResource): CalendarEvent =>
      project(
        resource,
        resource.master,
        eventTimes(resource.master),
        name,
        sourceId,
        calendar,
        principal,
        tag,
        noScheduling,
      )
    const base = kind === 'update' ? mutation.change.revision : kind === 'delete' ? mutation.revision : undefined
    const reconcile = async ({ digest }: Attempt, acknowledged = false): Promise<CalendarEvent | null> => {
      const after = await get(url)
      if (digest === null && after === null) return null
      // Still at the revision the change was made on: an applied edit or delete would have changed or
      // removed it, so the request did not land, and its If-Match makes a second one safe. Never for a
      // create: a missing event may have been created and then deleted elsewhere.
      if (!acknowledged && after && strong(after.tag) && after.tag === base) {
        throw new ICloudWriteNotApplied({ status: 503, message: 'iCloud did not apply this change yet.' })
      }
      if (
        digest !== null &&
        after &&
        ordinary(after.resource) &&
        (acknowledged || fingerprint(after.resource.root.toString()) === digest)
      ) {
        return eventOf(after)
      }
      throw unknownWrite()
    }
    // An attempt persisted before the request may have reached Apple. This path can only read.
    if (attempted) return { run: async () => reconcile(attempted) }
    const allowed = kind === 'create' ? calendar.calendar.writable : kind === 'update' ? calendar.edit : calendar.remove
    if (!allowed) throw unsupported('This iCloud calendar no longer allows this change.')
    const condition: Record<string, string> = {}
    let body: string | undefined
    if (kind === 'create') {
      if (await get(url)) throw conflict()
      condition['If-None-Match'] = '*'
      body = newResource(mutation.fields, uid, principal).root.toString()
    } else {
      const revision = kind === 'update' ? mutation.change.revision : mutation.revision
      const latest = await get(url)
      if (!latest || !strong(latest.tag) || latest.tag !== revision || !ordinary(latest.resource)) throw conflict()
      condition['If-Match'] = latest.tag
      if (kind === 'update') {
        if (!patch(latest.resource, mutation.change, principal)) return { run: async () => eventOf(latest) }
        body = latest.resource.root.toString()
      }
    }
    if (body !== undefined) condition['Content-Type'] = 'text/calendar; charset=utf-8'
    const attempt = { digest: body === undefined ? null : fingerprint(body) }
    return {
      attempt,
      run: async () => {
        const acknowledged = await write(url, kind === 'delete' ? 'DELETE' : 'PUT', condition, body).catch(
          (error: unknown) => {
            if (error instanceof ApiError && error.status === 429) {
              throw new ICloudWriteNotApplied({ status: error.status, message: error.message })
            }
            throw error
          },
        )
        return reconcile(attempt, acknowledged)
      },
    }
  }

  return {
    principalId: principal.id,
    list,
    read,
    syncToken: async (calendarId) => collectionToken(client, (await collection(calendarId)).url),
    sync: async (calendarId, sourceId, range, since) => {
      const calendar = await collection(calendarId)
      const delta = await collectionDelta(client, calendar.url, since)
      if (delta === null) return null
      const permissions = delta.bodies.length > 0 ? await access(calendar) : noScheduling
      try {
        const fresh = projectRows(delta.bodies, calendar, sourceId, range, permissions)
        return fresh.unreadable === undefined ? { token: delta.token, names: delta.names, ...fresh } : null
      } catch (error) {
        if (error instanceof BadAnswer) return null
        throw error
      }
    },
    create,
    prepareOrdinary,
    blockRevision: async (calendarId: string, id: string) => {
      const calendar = await collection(calendarId)
      const { name, key } = splitEventId(id)
      const latest = await get(member(calendar, name))
      if (
        key !== undefined ||
        !latest ||
        !strong(latest.tag) ||
        latest.resource.master.isRecurring() ||
        scheduled(latest.resource) ||
        latest.resource.master.component.getFirstPropertyValue(blockMarker) !== '1' ||
        resourceName(latest.resource.master.uid) !== name
      ) {
        throw unsupported('This iCloud event is no longer a MyCal block.')
      }
      return latest.tag
    },
    verify: async () => {
      const calendars = await list()
      let failure: Error | undefined
      for (const calendar of calendars) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- Verify one calendar and stop; do not fetch all on setup.
          await read(calendar.id, '', shortRange())
          return calendars
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) throw error
          if (error instanceof Error) failure = error
        }
      }
      throw failure ?? unsupported('iCloud did not return an event calendar that MyCal could read.')
    },
    repeat: async (calendarId: string, id: string) => {
      const calendar = await collection(calendarId)
      const latest = await get(member(calendar, splitEventId(id).name))
      if (!latest) throw conflict()
      return repeatOf(latest.resource)
    },
    update: async (calendarId: string, change: EventChange) => {
      const calendar = await collection(calendarId, true)
      if (!calendar.edit) throw unsupported('This iCloud calendar does not allow editing events.')
      const found = await current(calendar, change.id, change.revision)
      const existingMeeting = scheduled(found.resource)
      const adding = !existingMeeting && (change.fields.guests?.length ?? 0) > 0
      if ((existingMeeting || adding) && change.fields.repeat !== null && change.fields.repeat !== undefined) {
        throw unsupported('MyCal cannot schedule recurring iCloud meetings.')
      }
      await organizer(calendar, found.resource, change.fields.notifyGuests, adding)
      if (!patch(found.resource, change, principal, found.key)) return
      if (adding) addOrganizer(found.resource.master, principal)
      await replace(found)
    },
    delete: async (calendarId: string, eventId: string, scope: EditScope, notify?: boolean, revision?: string) => {
      const calendar = await collection(calendarId, true)
      const found = await current(calendar, eventId, revision)
      await organizer(calendar, found.resource, notify)
      if (scope === 'this' && found.key !== undefined) {
        if (!calendar.edit) throw unsupported('This iCloud calendar does not allow editing a series.')
        exclude(found.resource, found.key)
        return replace(found)
      }
      if (!calendar.remove) throw unsupported('This iCloud calendar does not allow removing events.')
      await write(found.url, 'DELETE', { 'If-Match': found.tag })
      if (await readBack(found.url)) throw unknownWrite()
    },
    move: async (calendarId: string, id: string, targetId: string, revision?: string) => {
      if (calendarId === targetId) throw unsupported('Moving this iCloud event is not supported.')
      const source = await collection(calendarId, true)
      const target = await collection(targetId)
      if (
        !source.remove ||
        !target.calendar.writable ||
        target.url.origin !== source.url.origin ||
        !(await options(source)).move
      ) {
        throw unsupported('These iCloud calendars do not allow this move.')
      }
      const found = await current(source, id, revision)
      if (
        found.key !== undefined ||
        scheduled(found.resource) ||
        found.resource.master.component.hasProperty(blockMarker)
      ) {
        throw unsupported('iCloud series, meetings, and blocks cannot move between calendars.')
      }
      const destination = member(target, splitEventId(id).name)
      const body = found.resource.root.toString()
      await write(found.url, 'MOVE', { Destination: destination.href, Overwrite: 'F', 'If-Match': found.tag })
      const [prev, next] = await Promise.all([readBack(found.url), readBack(destination)])
      if (prev || !next || next.resource.root.toString() !== body) throw unknownWrite()
    },
    respond: async (
      calendarId: string,
      eventId: string,
      reply: InviteReply,
      scope: EditScope,
      note?: string,
      revision?: string,
    ) => {
      const calendar = await collection(calendarId, true)
      const permissions = await access(calendar)
      if (!calendar.edit || !permissions.reply || note !== undefined) {
        throw unsupported('This iCloud calendar cannot send this reply from MyCal.')
      }
      const found = await current(calendar, eventId, revision)
      const selected = found.key === undefined ? undefined : found.resource.exceptions.get(found.key)
      if (!replyAttendee(found.resource, selected ?? found.resource.master, principal)) {
        throw unsupported('The iCloud account cannot answer this invitation.')
      }
      const key = scope === 'this' ? found.key : undefined
      const changed = patchReply(found.resource, principal, reply, key)
      if (changed.length > 0) {
        await replace(found, (after) =>
          changed.every((occurrence) => confirmsReply(after, principal, reply, occurrence)),
        )
      }
    },
  }
}
