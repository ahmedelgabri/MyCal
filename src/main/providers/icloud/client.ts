import { createHash, randomUUID } from 'node:crypto'

import { Clock, Effect } from 'effect'
import ICAL from 'ical.js'

import { ApiError } from '../../../shared/errors'
import type {
  CalendarEvent,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  ImportedEvent,
  InviteReply,
} from '../../../shared/types'
import type { BlockWrite, WriteAnswer } from '../../engine/io'
import { firstReason, shownFields, type BlockFacts, type OriginalFacts } from '../../engine/reads'
import type { BlockTag } from '../../engine/tag'
import { isCancelled } from '../../feeds/ics'
import type { FetchedEvents, RemoteCalendar, TimeRange } from '../types'
import { addOrganizer, BLOCK_MARKER, confirmsReply, exclude, newResource, patch, patchReply, writeTag } from './changes'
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
  known,
  memberName,
  multistatus,
  propfind,
  release,
  requireStatus,
  responseText,
  value,
  type Credentials,
  type DavRow,
  type ICloudError,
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

const noScheduling: MeetingAccess = { organize: false, reply: false }
const davTime = (time: Date): string => time.toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
const fingerprint = (data: string): string => createHash('sha256').update(data).digest('hex')
const resourceName = (uid: string): string => `${fingerprint(uid)}.ics`
const shortRange = (now: number): TimeRange => ({ start: new Date(now), end: new Date(now + 7 * 86_400_000) })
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

/** A block write's answer, with the block as iCloud has it after the write, for the stored events. */
export interface Written {
  answer: WriteAnswer
  fresh?: CalendarEvent
}

/** The resource name of a block made from this UID: the same rule as every event MyCal makes on iCloud. */
export const icloudBlockId = (uid: string): string => resourceName(uid)

/** The write did not reach the calendar for certain, so the queue may send it again under its condition. */
export class ICloudWriteNotApplied extends ApiError {}

type Attempt = { digest: string | null }
interface PreparedMutation {
  attempt?: Attempt
  run: Request<CalendarEvent | null>
  /** Set by `run`: whether iCloud itself answered that it applied the request. A result only read back, as after a restart, is not that. */
  sent: { acknowledged: boolean }
}

/** A request to iCloud, as an effect: interrupting it stops what it sends. */
type Request<A> = Effect.Effect<A, ICloudError>

export interface ICloudClient {
  principalId: string
  list: Request<RemoteCalendar[]>
  /** The calendars, once one of them could be read: a sign-in that cannot read events is no sign-in. */
  verify: Request<RemoteCalendar[]>
  read: (calendarId: string, sourceId: string, range: TimeRange) => Request<FetchedEvents>
  sync: (
    calendarId: string,
    sourceId: string,
    range: TimeRange,
    since: string,
  ) => Request<({ token: string; names: string[] } & FetchedEvents) | null>
  syncToken: (calendarId: string) => Request<string | null>
  create: (
    calendarId: string,
    sourceId: string,
    fields: EventFields,
    imported?: ImportedEvent,
    keepUid?: boolean,
    block?: boolean,
  ) => Request<CalendarEvent>
  prepareOrdinary: (
    calendarId: string,
    sourceId: string,
    mutation: OrdinaryMutation,
    attempted?: Attempt,
  ) => Request<PreparedMutation>
  blockRevision: (calendarId: string, id: string) => Request<string>
  blockFacts: (calendarId: string, sourceId: string, id: string) => Request<BlockFacts>
  originalFacts: (calendarId: string, sourceId: string, id: string) => Request<OriginalFacts>
  writeBlock: (calendarId: string, sourceId: string, id: string, write: BlockWrite, etag: string) => Request<Written>
  createBlock: (
    calendarId: string,
    sourceId: string,
    uid: string,
    fields: EventFields,
    tag: BlockTag,
  ) => Request<Written>
  repeat: (calendarId: string, id: string) => Request<CurrentRepeat>
  update: (calendarId: string, change: EventChange) => Request<void>
  /**
   * With `uid`, only the event that has it. True when iCloud itself answered that it applied the delete;
   * false when only a read afterwards showed the event gone.
   */
  delete: (
    calendarId: string,
    eventId: string,
    scope: EditScope,
    notify?: boolean,
    revision?: string,
    uid?: string,
  ) => Request<boolean>
  move: (calendarId: string, id: string, targetId: string, revision?: string) => Request<void>
  respond: (
    calendarId: string,
    eventId: string,
    reply: InviteReply,
    scope: EditScope,
    note?: string,
    revision?: string,
  ) => Request<void>
}

function member(calendar: Collection, name: string): URL {
  const url = davUrl(calendar.url.origin, `${collectionPath(calendar.url)}${name}`)
  if (memberName(calendar.url, url) !== name) throw invalid()
  return url
}

export const openICloud = (
  credentials: Credentials,
  expectedPrincipal?: string,
  send: typeof fetch = fetch,
): Request<ICloudClient> =>
  Effect.gen(function* () {
    const client = davClient(credentials, send)
    const principal = yield* discoverPrincipal(client)
    if (expectedPrincipal !== undefined && expectedPrincipal !== principal.id)
      return yield* unsupported('Sign in to the same iCloud account to reconnect it.')
    let collections = new Map<string, Collection>()

    const loadCollections: Request<Collection[]> = discoverCollections(client, principal).pipe(
      Effect.tap((found) =>
        Effect.sync(() => {
          collections = new Map(found.map((item) => [item.calendar.id, item]))
        }),
      ),
    )

    const collection = (calendarId: string, fresh = false): Request<Collection> =>
      Effect.gen(function* () {
        if (fresh || !collections.has(calendarId)) yield* loadCollections
        const found = collections.get(calendarId)
        if (!found) return yield* unsupported('This iCloud calendar is no longer available.')
        return found
      })

    const options = (calendar: Collection): Request<{ move: boolean; autoSchedule: boolean }> =>
      Effect.gen(function* () {
        const { response } = yield* client(calendar.url, { method: 'OPTIONS' })
        if (response.status === 401) yield* requireStatus(response, 200)
        const has = (header: string, token: string): boolean =>
          response.ok && (response.headers.get(header) ?? '').split(',').some((flag) => flag.trim() === token)
        const result = { move: has('Allow', 'MOVE'), autoSchedule: has('DAV', 'calendar-auto-schedule') }
        yield* release(response)
        return result
      })

    const access = (calendar: Collection): Request<MeetingAccess> =>
      Effect.gen(function* () {
        if (!calendar.own && !calendar.remove) return noScheduling
        const { move, autoSchedule } = yield* options(calendar)
        const withoutScheduling = { ...noScheduling, move }
        if (!autoSchedule || !calendar.own || !principal.outbox) return withoutScheduling
        const result = yield* propfind(client, principal.outbox, '<d:current-user-privilege-set/>', 0)
        if ([403, 404, 405, 501].includes(result.response.status)) {
          return yield* release(result.response).pipe(Effect.as(withoutScheduling))
        }
        const rows = yield* multistatus(result.response)
        return yield* known((): MeetingAccess => {
          const row = rows.find(
            (item) => davUrl(result.url.href, item.href).href === result.url.href && item.status === undefined,
          )
          const set = row?.prop(DAV, 'current-user-privilege-set')
          const privileges = set ? children(set, DAV, 'privilege') : []
          const can = (name: string): boolean =>
            privileges.some(
              (el) => child(el, CALDAV, name) ?? child(el, CALDAV, 'schedule-send') ?? child(el, DAV, 'all'),
            )
          return {
            organize:
              can('schedule-send-invite') && [...principal.addresses].some((address) => address.startsWith('mailto:')),
            reply: can('schedule-send-reply'),
            move,
          }
        })
      })

    const get = (url: URL): Request<ReadResource | null> =>
      Effect.gen(function* () {
        const { response } = yield* client(url, { method: 'GET', headers: { Accept: 'text/calendar' } })
        if (response.status === 404) return yield* release(response).pipe(Effect.as(null))
        yield* requireStatus(response, 200)
        const text = yield* responseText(response, 4 * 1024 * 1024)
        return { resource: yield* readResource(text), tag: response.headers.get('ETag') }
      })

    const read = (calendarId: string, sourceId: string, range: TimeRange): Request<FetchedEvents> =>
      Effect.gen(function* () {
        const calendar = yield* collection(calendarId)
        const permissions = yield* access(calendar)
        const { response } = yield* client(calendar.url, {
          method: 'REPORT',
          headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
          body:
            `<c:calendar-query ${XML_NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>` +
            '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
            `<c:time-range start="${davTime(range.start)}" end="${davTime(range.end)}"/>` +
            '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>',
        })
        const rows = yield* multistatus(response)
        return yield* projectRows(rows, calendar, sourceId, range, permissions)
      })

    /** The events of one member, as shown in the range. */
    const projectMember = (
      data: string,
      tag: string,
      name: string,
      calendar: Collection,
      sourceId: string,
      range: TimeRange,
      permissions: MeetingAccess,
    ): Request<CalendarEvent[]> =>
      readShown(data).pipe(
        Effect.flatMap((shown) =>
          known(() => {
            const projected: CalendarEvent[] = []
            for (const { resource, key: own } of shown) {
              inRange(resource, range, (item, times, key) => {
                const revision = resource.master.isRecurrenceException() ? null : tag
                projected.push(
                  project(
                    resource,
                    item,
                    times,
                    name,
                    sourceId,
                    calendar,
                    principal,
                    revision,
                    permissions,
                    key ?? own,
                  ),
                )
              })
            }
            return projected
          }),
        ),
      )

    const projectRows = (
      rows: DavRow[],
      calendar: Collection,
      sourceId: string,
      range: TimeRange,
      permissions: MeetingAccess,
    ): Request<FetchedEvents> =>
      Effect.gen(function* () {
        const names = new Set<string>()
        const members = yield* Effect.forEach(rows, (row) =>
          Effect.gen(function* () {
            const { name, data, tag } = yield* known(() => {
              if (row.status !== undefined || row.failed.length > 0) throw invalid()
              const found = memberName(calendar.url, davUrl(calendar.url.href, row.href))
              if (names.has(found)) throw invalid()
              names.add(found)
              const text = value(row.prop(CALDAV, 'calendar-data'))
              const etag = value(row.prop(DAV, 'getetag')).trim()
              if (!text || !etag) throw invalid()
              return { name: found, data: text, tag: etag }
            })
            // An event MyCal cannot read is named and left out, rather than the whole calendar.
            return yield* projectMember(data, tag, name, calendar, sourceId, range, permissions).pipe(
              Effect.map((events) => ({ events })),
              Effect.catchTag('BadAnswer', () => Effect.succeed({ unreadable: name })),
            )
          }),
        )
        const events = members.flatMap((found) => ('events' in found ? found.events : []))
        const unreadable = members.flatMap((found) => ('unreadable' in found ? [found.unreadable] : []))
        return { events, ...(unreadable.length > 0 ? { unreadable } : {}) }
      })

    const current = (calendar: Collection, id: string, revision?: string): Request<WriteResource> =>
      Effect.gen(function* () {
        if (revision === undefined || !strong(revision)) return yield* conflict()
        const { name, key } = yield* known(() => splitEventId(id))
        const url = yield* known(() => member(calendar, name))
        const existing = yield* get(url)
        if (!existing || existing.tag !== revision) return yield* conflict()
        const { resource } = existing
        if (isCancelled(resource.master) || resource.master.isRecurring() !== (key !== undefined)) {
          return yield* conflict()
        }
        if (key !== undefined) yield* known(() => originalTime(resource, key))
        return { resource, tag: revision, url, key }
      })

    /** Sends a change; false when its answer says nothing certain, so it is read back. */
    const write = (
      url: URL,
      method: 'PUT' | 'DELETE' | 'MOVE',
      headers: Record<string, string>,
      body?: string,
    ): Request<boolean> =>
      Effect.gen(function* () {
        const { response } = yield* client(url, { method, headers, body })
        const expected = method === 'DELETE' ? [200, 204] : [200, 201, 204]
        if (response.status >= 500 || response.status === 408 || (response.ok && !expected.includes(response.status))) {
          return yield* release(response).pipe(Effect.as(false))
        }
        yield* requireStatus(response, ...expected)
        yield* release(response)
        return true
      }).pipe(
        Effect.catchTags({
          Offline: () => Effect.succeed(false),
          BadAnswer: () => Effect.succeed(false),
        }),
      )

    /** What iCloud holds after a change; when it cannot be read, nobody knows whether the change landed. */
    const readBack = (url: URL): Request<ReadResource | null> =>
      get(url).pipe(Effect.catch(() => Effect.fail(unknownWrite())))

    /** True when iCloud itself acknowledged the write; false when only the read-back shows it. */
    const replace = ({ resource, url, tag }: WriteResource, confirm?: (after: Resource) => boolean): Request<boolean> =>
      Effect.gen(function* () {
        const body = resource.root.toString()
        const ok = yield* write(url, 'PUT', { 'If-Match': tag, 'Content-Type': 'text/calendar; charset=utf-8' }, body)
        const latest = yield* readBack(url)
        if (
          !latest ||
          latest.resource.master.uid !== resource.master.uid ||
          (!ok && latest.resource.root.toString() !== body) ||
          (confirm && !(yield* known(() => confirm(latest.resource))))
        ) {
          return yield* unknownWrite()
        }
        return ok
      })

    const putNew = (url: URL, resource: Resource, keepUid: boolean): Request<ReadResource> =>
      Effect.gen(function* () {
        const body = resource.root.toString()
        const sent = yield* write(
          url,
          'PUT',
          { 'If-None-Match': '*', 'Content-Type': 'text/calendar; charset=utf-8' },
          body,
        ).pipe(
          Effect.map((confirmed) => ({ confirmed })),
          // An import that keeps its UID may find itself there already, from an earlier try.
          Effect.catch((error) =>
            keepUid && error instanceof ApiError && error.status === 412
              ? get(url).pipe(
                  Effect.flatMap((existing) =>
                    !existing || existing.resource.master.uid !== resource.master.uid || scheduled(existing.resource)
                      ? Effect.fail(error)
                      : Effect.succeed({ existing }),
                  ),
                )
              : Effect.fail(error),
          ),
        )
        if ('existing' in sent) return sent.existing
        const fresh = yield* readBack(url)
        if (
          !fresh ||
          fresh.resource.master.uid !== resource.master.uid ||
          (!sent.confirmed && fresh.resource.root.toString() !== body)
        ) {
          return yield* unknownWrite()
        }
        return fresh
      })

    const create = (
      calendarId: string,
      sourceId: string,
      fields: EventFields,
      imported?: ImportedEvent,
      keepUid = false,
      block = false,
    ): Request<CalendarEvent> =>
      Effect.gen(function* () {
        const calendar = yield* collection(calendarId, true)
        if (!calendar.calendar.writable) return yield* unsupported('This iCloud calendar does not allow adding events.')
        const permissions = yield* access(calendar)
        if ((fields.guests?.length ?? 0) > 0 && fields.repeat) {
          return yield* unsupported('iCloud meetings with guests cannot repeat in MyCal.')
        }
        if ((fields.guests?.length ?? 0) > 0 && (!permissions.organize || fields.notifyGuests !== true)) {
          return yield* unsupported('This iCloud calendar cannot send these invitations from MyCal.')
        }
        const uid = keepUid && imported ? imported.uid : randomUUID()
        if (!uid || /[\r\n]/u.test(uid)) return yield* invalid()
        const name = resourceName(uid)
        const resource = yield* known(() => newResource(fields, uid, principal, imported))
        if (block) resource.master.component.addPropertyWithValue(BLOCK_MARKER, '1')
        const fresh = yield* putNew(yield* known(() => member(calendar, name)), resource, keepUid)
        const item = fresh.resource.master
        return yield* known(() =>
          project(
            fresh.resource,
            item,
            eventTimes(item),
            name,
            sourceId,
            calendar,
            principal,
            fresh.tag,
            permissions,
            item.isRecurring() ? recurrenceKey(item.startDate) : undefined,
          ),
        )
      })

    const organizer = (
      calendar: Collection,
      resource: Resource,
      notify: boolean | undefined,
      adding = false,
    ): Request<void> =>
      Effect.gen(function* () {
        if (!scheduled(resource) && !adding) return
        const permissions = yield* access(calendar)
        const who = organizerOf(resource.master)
        if (
          !permissions.organize ||
          notify !== true ||
          resource.master.isRecurring() ||
          (scheduled(resource) && (!who || !owned(who, principal) || !serverAgent(who)))
        ) {
          return yield* unsupported('This iCloud meeting cannot be changed by this account in MyCal.')
        }
      })

    const prepareOrdinary = (
      calendarId: string,
      sourceId: string,
      mutation: OrdinaryMutation,
      attempted?: Attempt,
    ): Request<PreparedMutation> =>
      Effect.gen(function* () {
        const { kind, uid } = mutation
        yield* known(() => {
          requireOrdinaryFields(mutation)
        })
        const name = yield* known(() => ordinaryName(mutation))
        const calendar = yield* collection(calendarId, true)
        const url = yield* known(() => member(calendar, name))
        const ordinary = (resource: Resource): boolean =>
          resource.master.uid === uid &&
          !isCancelled(resource.master) &&
          !resource.master.isRecurring() &&
          !['exdate', 'exrule', BLOCK_MARKER].some((property) => resource.master.component.hasProperty(property)) &&
          !scheduled(resource)
        const eventOf = ({ resource, tag }: ReadResource): Request<CalendarEvent> =>
          known(() =>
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
            ),
          )
        const base = kind === 'update' ? mutation.change.revision : kind === 'delete' ? mutation.revision : undefined
        const reconcile = ({ digest }: Attempt, acknowledged = false): Request<CalendarEvent | null> =>
          Effect.gen(function* () {
            const after = yield* get(url)
            if (digest === null && after === null) return null
            // Still at the revision the change was made on: an applied edit or delete would have changed or
            // removed it, so the request did not land, and its If-Match makes a second one safe. Never for a
            // create: a missing event may have been created and then deleted elsewhere.
            if (!acknowledged && after && strong(after.tag) && after.tag === base) {
              return yield* new ICloudWriteNotApplied({ status: 503, message: 'iCloud did not apply this change yet.' })
            }
            if (
              digest !== null &&
              after &&
              ordinary(after.resource) &&
              (acknowledged || fingerprint(after.resource.root.toString()) === digest)
            ) {
              return yield* eventOf(after)
            }
            return yield* unknownWrite()
          })
        // An attempt persisted before the request may have reached Apple. This path can only read.
        const sent = { acknowledged: false }
        if (attempted) return { run: reconcile(attempted), sent }
        const allowed =
          kind === 'create' ? calendar.calendar.writable : kind === 'update' ? calendar.edit : calendar.remove
        if (!allowed) return yield* unsupported('This iCloud calendar no longer allows this change.')
        const condition: Record<string, string> = {}
        let body: string | undefined
        if (kind === 'create') {
          if (yield* get(url)) return yield* conflict()
          condition['If-None-Match'] = '*'
          body = (yield* known(() => newResource(mutation.fields, uid, principal))).root.toString()
        } else {
          const revision = kind === 'update' ? mutation.change.revision : mutation.revision
          const latest = yield* get(url)
          if (!latest || !strong(latest.tag) || latest.tag !== revision || !ordinary(latest.resource)) {
            return yield* conflict()
          }
          condition['If-Match'] = latest.tag
          const unchanged =
            kind === 'update' && !(yield* known(() => patch(latest.resource, mutation.change, principal)))
          if (unchanged) return { run: eventOf(latest), sent }
          if (kind === 'update') body = latest.resource.root.toString()
        }
        if (body !== undefined) condition['Content-Type'] = 'text/calendar; charset=utf-8'
        const attempt = { digest: body === undefined ? null : fingerprint(body) }
        return {
          attempt,
          sent,
          run: write(url, kind === 'delete' ? 'DELETE' : 'PUT', condition, body).pipe(
            // Too many requests: iCloud applied nothing, and the same request may go again later.
            Effect.catch((error) =>
              Effect.fail(
                error instanceof ApiError && error.status === 429
                  ? new ICloudWriteNotApplied({ status: error.status, message: error.message })
                  : error,
              ),
            ),
            Effect.tap((acknowledged) =>
              Effect.sync(() => {
                sent.acknowledged = acknowledged
              }),
            ),
            Effect.flatMap((acknowledged) => reconcile(attempt, acknowledged)),
          ),
        }
      })

    /** Whether the account can still read the calendar, asked of iCloud now: a 404 means "deleted" only then. */
    const stillListed = (calendarId: string): Request<boolean> =>
      collection(calendarId, true).pipe(
        Effect.as(true),
        Effect.catchTag('NotSupported', () => Effect.succeed(false)),
      )

    const notThere = (calendarId: string, missing: BlockFacts | OriginalFacts): Request<BlockFacts | OriginalFacts> =>
      stillListed(calendarId).pipe(
        Effect.map((listed) => (listed ? missing : { kind: 'unknown', reason: 'the calendar is no longer shared' })),
      )

    const blockFacts = (calendarId: string, sourceId: string, id: string): Request<BlockFacts> =>
      Effect.gen(function* () {
        const { name, key } = yield* known(() => splitEventId(id))
        if (key !== undefined) return { kind: 'unknown', reason: 'an occurrence of a series' }
        const calendar = yield* collection(calendarId)
        const found = yield* get(yield* known(() => member(calendar, name)))
        if (!found) return (yield* notThere(calendarId, { kind: 'missing' })) as BlockFacts
        if (!strong(found.tag)) return { kind: 'unknown', reason: 'iCloud gave no version' }
        const { resource, tag } = found
        const { master } = resource
        const why = firstReason([
          [isCancelled(master), 'cancelled'],
          [master.isRecurring(), 'repeats'],
          [scheduled(resource), 'has guests'],
          [resourceName(master.uid) !== name, 'not an event MyCal made'],
          [!calendar.edit || !calendar.remove, 'on a read-only calendar'],
        ])
        const event = yield* known(() =>
          project(resource, master, eventTimes(master), name, sourceId, calendar, principal, tag, noScheduling),
        )
        return {
          kind: 'found',
          etag: tag,
          ...(event.tag === undefined ? {} : { stored: event.tag }),
          ordinary: why === undefined,
          ...(why === undefined ? {} : { why }),
          fields: shownFields(event),
        }
      })

    const originalFacts = (calendarId: string, sourceId: string, id: string): Request<OriginalFacts> =>
      Effect.gen(function* () {
        const { name, key } = yield* known(() => splitEventId(id))
        const calendar = yield* collection(calendarId)
        const found = yield* get(yield* known(() => member(calendar, name)))
        // A 404 is "deleted" only once the real-account checks show that a calendar no longer shared
        // answers otherwise (docs/REAL-ACCOUNT-CHECKS.md). Until then a block of it waits.
        if (!found) return { kind: 'unknown', reason: 'iCloud does not have the event there' }
        if (!strong(found.tag)) return { kind: 'unknown', reason: 'iCloud gave no version' }
        const { resource, tag } = found
        const { master } = resource
        const identity = { uid: master.uid, slot: key ?? '', series: key === undefined ? '' : name }
        if (isCancelled(master)) return { kind: 'cancelled', ...identity }
        if (master.isRecurring() !== (key !== undefined))
          return { kind: 'unknown', reason: 'it repeats now, or no longer' }
        let item = master
        let times = eventTimes(master)
        const changed = key === undefined ? undefined : resource.exceptions.get(key)
        if (changed && isCancelled(changed)) return { kind: 'cancelled', ...identity }
        if (changed) {
          item = changed
          times = eventTimes(changed)
        }
        if (key !== undefined && !changed) {
          // iCloud deletes one occurrence with an EXDATE. An occurrence the rule no longer makes for
          // another reason, such as the whole series moved or split, is no cancel.
          const time = yield* known(() => originalTime(resource, key)).pipe(
            Effect.catchTag('NotSupported', () => Effect.succeed(null)),
          )
          if (time === null) {
            const skipped = master.component
              .getAllProperties('exdate')
              .some((property) =>
                property.getValues().some((day) => day instanceof ICAL.Time && recurrenceKey(day) === key),
              )
            return skipped
              ? { kind: 'cancelled', ...identity }
              : { kind: 'unknown', reason: 'the series no longer has that occurrence' }
          }
          const details = master.getOccurrenceDetails(time)
          times = { start: details.startDate, end: details.endDate }
        }
        const occurrence = item
        const event = yield* known(() =>
          project(resource, occurrence, times, name, sourceId, calendar, principal, tag, noScheduling, key),
        )
        return {
          kind: 'found',
          ...identity,
          tagged: event.tag !== undefined || master.component.hasProperty(BLOCK_MARKER),
          ...(event.response === undefined ? {} : { selfAnswer: event.response }),
          fields: shownFields(event),
          version: tag,
        }
      })

    const freshEvent = (
      found: ReadResource,
      name: string,
      sourceId: string,
      calendar: Collection,
    ): Request<CalendarEvent> =>
      known(() =>
        project(
          found.resource,
          found.resource.master,
          eventTimes(found.resource.master),
          name,
          sourceId,
          calendar,
          principal,
          found.tag,
          noScheduling,
        ),
      )

    const writeBlock = (
      calendarId: string,
      sourceId: string,
      id: string,
      change: BlockWrite,
      etag: string,
    ): Request<Written> =>
      Effect.gen(function* () {
        const { name, key } = yield* known(() => splitEventId(id))
        if (key !== undefined) return { answer: { kind: 'refused', reason: 'an occurrence of a series' } }
        const calendar = yield* collection(calendarId)
        const url = yield* known(() => member(calendar, name))
        const found = yield* get(url)
        if (!found) return { answer: { kind: 'missing' } }
        // Changed since the engine read it: the same answer as a 412, without sending anything.
        if (found.tag !== etag) return { answer: { kind: 'conflict' } }
        if (change.kind === 'delete') {
          yield* write(url, 'DELETE', { 'If-Match': etag })
          const after = yield* get(url)
          return after === null
            ? { answer: { kind: 'done' } }
            : { answer: { kind: 'unclear', reason: 'the block is still there' } }
        }
        const { resource } = found
        if (change.kind === 'update') {
          const now = shownFields(yield* freshEvent(found, name, sourceId, calendar))
          yield* known(() =>
            patch(resource, { sourceId, id, previous: now, fields: change.fields, scope: 'this' }, principal),
          )
        }
        yield* known(() => {
          writeTag(resource.master, change.kind === 'update' ? change.tag : null)
        })
        const body = resource.root.toString()
        const confirmed = yield* write(
          url,
          'PUT',
          { 'If-Match': etag, 'Content-Type': 'text/calendar; charset=utf-8' },
          body,
        )
        const after = yield* get(url)
        if (!after) return { answer: { kind: 'unclear', reason: 'the block is gone after the write' } }
        if (!confirmed && after.resource.root.toString() !== body) {
          return { answer: { kind: 'unclear', reason: 'iCloud may not have applied the change' } }
        }
        const fresh = yield* freshEvent(after, name, sourceId, calendar)
        return { answer: { kind: 'done', ...(strong(after.tag) ? { etag: after.tag } : {}) }, fresh }
      })

    const createBlock = (
      calendarId: string,
      sourceId: string,
      uid: string,
      fields: EventFields,
      tag: BlockTag,
    ): Request<Written> =>
      Effect.gen(function* () {
        const calendar = yield* collection(calendarId, true)
        if (!calendar.calendar.writable) return { answer: { kind: 'refused', reason: 'a read-only calendar' } }
        const name = resourceName(uid)
        const resource = yield* known(() => newResource(fields, uid, principal))
        yield* known(() => {
          writeTag(resource.master, tag)
        })
        const fresh = yield* putNew(yield* known(() => member(calendar, name)), resource, false)
        return {
          answer: { kind: 'done', ...(strong(fresh.tag) ? { etag: fresh.tag } : {}) },
          fresh: yield* freshEvent(fresh, name, sourceId, calendar),
        }
      })

    const list: Request<RemoteCalendar[]> = loadCollections.pipe(
      Effect.flatMap((found) =>
        Effect.forEach(
          found,
          (item) =>
            access(item).pipe(
              Effect.map((permissions) => ({
                ...item.calendar,
                canInvite: item.calendar.writable && permissions.organize,
                canMove: item.calendar.writable,
              })),
            ),
          { concurrency: 'unbounded' },
        ),
      ),
    )

    /** Reads the calendars one after the other until one can be read; a refused password stops it at once. */
    const readOne = (
      calendars: RemoteCalendar[],
      rest: RemoteCalendar[],
      failure?: ICloudError,
    ): Request<RemoteCalendar[]> => {
      const [first, ...others] = rest
      if (!first)
        return Effect.fail(failure ?? unsupported('iCloud did not return an event calendar that MyCal could read.'))
      return Clock.currentTimeMillis.pipe(
        Effect.flatMap((now) => read(first.id, '', shortRange(now))),
        Effect.as(calendars),
        Effect.catch((error) =>
          error instanceof ApiError && error.status === 401 ? Effect.fail(error) : readOne(calendars, others, error),
        ),
      )
    }

    return {
      principalId: principal.id,
      list,
      read,
      syncToken: (calendarId) =>
        collection(calendarId).pipe(Effect.flatMap((calendar) => collectionToken(client, calendar.url))),
      sync: (calendarId, sourceId, range, since) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId)
          const delta = yield* collectionDelta(client, calendar.url, since)
          if (delta === null) return null
          const permissions = delta.bodies.length > 0 ? yield* access(calendar) : noScheduling
          // A delta with an event MyCal cannot read is no delta: the calendar is read in full instead.
          return yield* projectRows(delta.bodies, calendar, sourceId, range, permissions).pipe(
            Effect.map((fresh) =>
              fresh.unreadable === undefined ? { token: delta.token, names: delta.names, ...fresh } : null,
            ),
            Effect.catchTag('BadAnswer', () => Effect.succeed(null)),
          )
        }),
      create,
      prepareOrdinary,
      blockFacts,
      originalFacts,
      writeBlock,
      createBlock,
      blockRevision: (calendarId, id) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId)
          const { name, key } = yield* known(() => splitEventId(id))
          const latest = yield* get(yield* known(() => member(calendar, name)))
          if (
            key !== undefined ||
            !latest ||
            !strong(latest.tag) ||
            latest.resource.master.isRecurring() ||
            scheduled(latest.resource) ||
            latest.resource.master.component.getFirstPropertyValue(BLOCK_MARKER) !== '1' ||
            resourceName(latest.resource.master.uid) !== name
          ) {
            return yield* unsupported('This iCloud event is no longer a MyCal block.')
          }
          return latest.tag
        }),
      verify: list.pipe(Effect.flatMap((calendars) => readOne(calendars, calendars))),
      repeat: (calendarId, id) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId)
          const latest = yield* get(yield* known(() => member(calendar, splitEventId(id).name)))
          if (!latest) return yield* conflict()
          return yield* known(() => repeatOf(latest.resource))
        }),
      update: (calendarId, change) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId, true)
          if (!calendar.edit) return yield* unsupported('This iCloud calendar does not allow editing events.')
          const found = yield* current(calendar, change.id, change.revision)
          const existingMeeting = scheduled(found.resource)
          const adding = !existingMeeting && (change.fields.guests?.length ?? 0) > 0
          if ((existingMeeting || adding) && change.fields.repeat !== null && change.fields.repeat !== undefined) {
            return yield* unsupported('MyCal cannot schedule recurring iCloud meetings.')
          }
          yield* organizer(calendar, found.resource, change.fields.notifyGuests, adding)
          if (!(yield* known(() => patch(found.resource, change, principal, found.key)))) return
          if (adding) {
            yield* known(() => {
              addOrganizer(found.resource.master, principal)
            })
          }
          yield* replace(found)
        }),
      delete: (calendarId, eventId, scope, notify, revision, uid) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId, true)
          const found = yield* current(calendar, eventId, revision)
          if (uid !== undefined && found.resource.master.uid !== uid) return yield* conflict()
          yield* organizer(calendar, found.resource, notify)
          if (scope === 'this' && found.key !== undefined) {
            if (!calendar.edit) return yield* unsupported('This iCloud calendar does not allow editing a series.')
            const { key } = found
            yield* known(() => {
              exclude(found.resource, key)
            })
            return yield* replace(found)
          }
          if (!calendar.remove) return yield* unsupported('This iCloud calendar does not allow removing events.')
          const acknowledged = yield* write(found.url, 'DELETE', { 'If-Match': found.tag })
          if (yield* readBack(found.url)) return yield* unknownWrite()
          return acknowledged
        }),
      move: (calendarId, id, targetId, revision) =>
        Effect.gen(function* () {
          if (calendarId === targetId) return yield* unsupported('Moving this iCloud event is not supported.')
          const source = yield* collection(calendarId, true)
          const target = yield* collection(targetId)
          const refused = unsupported('These iCloud calendars do not allow this move.')
          if (!source.remove || !target.calendar.writable || target.url.origin !== source.url.origin) {
            return yield* refused
          }
          if (!(yield* options(source)).move) return yield* refused
          const found = yield* current(source, id, revision)
          if (
            found.key !== undefined ||
            scheduled(found.resource) ||
            found.resource.master.component.hasProperty(BLOCK_MARKER)
          ) {
            return yield* unsupported('iCloud series, meetings, and blocks cannot move between calendars.')
          }
          const destination = yield* known(() => member(target, splitEventId(id).name))
          const body = found.resource.root.toString()
          yield* write(found.url, 'MOVE', { Destination: destination.href, Overwrite: 'F', 'If-Match': found.tag })
          const [prev, next] = yield* Effect.all([readBack(found.url), readBack(destination)], {
            concurrency: 'unbounded',
          })
          if (prev || !next || next.resource.root.toString() !== body) return yield* unknownWrite()
        }),
      respond: (calendarId, eventId, reply, scope, note, revision) =>
        Effect.gen(function* () {
          const calendar = yield* collection(calendarId, true)
          const permissions = yield* access(calendar)
          if (!calendar.edit || !permissions.reply || note !== undefined) {
            return yield* unsupported('This iCloud calendar cannot send this reply from MyCal.')
          }
          const found = yield* current(calendar, eventId, revision)
          const selected = found.key === undefined ? undefined : found.resource.exceptions.get(found.key)
          if (!(yield* known(() => replyAttendee(found.resource, selected ?? found.resource.master, principal)))) {
            return yield* unsupported('The iCloud account cannot answer this invitation.')
          }
          const key = scope === 'this' ? found.key : undefined
          const changed = yield* known(() => patchReply(found.resource, principal, reply, key))
          if (changed.length > 0) {
            yield* replace(found, (after) =>
              changed.every((occurrence) => confirmsReply(after, principal, reply, occurrence)),
            )
          }
        }),
    } satisfies ICloudClient
  })
