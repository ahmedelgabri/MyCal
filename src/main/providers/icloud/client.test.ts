import assert from 'node:assert/strict'

import { Effect, Fiber } from 'effect'
import { afterEach, expect, it } from 'vitest'

import { EMAIL_ICLOUD, PASSWORD_ICLOUD, icsEvent, startFakeICloud, type FakeICloud } from '../../../../e2e/fake-icloud'
import type { CalendarEvent, EventChange } from '../../../shared/types'
import type { RemoteCalendar } from '../types'
import { openICloud, type ICloudClient } from './client'

/** Runs a request to the fake iCloud, as the account service does. */
const run = Effect.runPromise

const account = { email: EMAIL_ICLOUD, password: PASSWORD_ICLOUD }
const range = { start: new Date('2026-11-24T00:00:00Z'), end: new Date('2026-11-30T00:00:00Z') }
const appointment = (title: string, ...extra: string[]): string =>
  icsEvent('event-uid', title, '2026-11-25T09:00:00Z', '2026-11-25T10:00:00Z', ...extra)

const close: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(close.splice(0).map(async (stop) => stop()))
})

interface Setup {
  fake: FakeICloud
  client: ICloudClient
  own: RemoteCalendar
  shared: RemoteCalendar
  archive: RemoteCalendar
  read: () => Promise<CalendarEvent[]>
  first: () => Promise<CalendarEvent>
}

async function setup(scheduling = false): Promise<Setup> {
  const fake = await startFakeICloud()
  close.push(fake.close)
  fake.state.archive = true
  fake.state.scheduling = scheduling
  const client = await run(openICloud(account, undefined, fake.fetchDAV))
  const calendars = await run(client.verify)
  const own = calendars.find(({ title }) => title === 'Direct Personal')
  const shared = calendars.find(({ title }) => title === 'Shared View')
  const archive = calendars.find(({ title }) => title === 'Archive')
  if (!own || !shared || !archive) throw new Error('Expected two writable calendars and a read-only calendar')
  const read = async (): Promise<CalendarEvent[]> =>
    (await run(client.read(own.id, `icloud:test/${own.id}`, range))).events
  const first = async (): Promise<CalendarEvent> => {
    const [event] = await read()
    if (!event) throw new Error('DAV fixture did not return the event')
    return event
  }
  return { fake, client, own, shared, archive, read, first }
}

const rename = (event: CalendarEvent, title: string): EventChange => {
  const { guests: _guests, ...previous } = event
  return {
    sourceId: event.sourceId,
    id: event.id,
    revision: event.revision,
    scope: 'this',
    previous,
    fields: { ...previous, title },
  }
}

it('discovers the principal on a shard, respects privileges and rejects an incomplete range', async () => {
  const { fake, client, own, shared, read } = await setup()
  expect(own).toMatchObject({ title: 'Direct Personal', color: '#aa33ee', writable: true, canInvite: false })
  expect(shared).toMatchObject({ title: 'Shared View', writable: false })
  await expect(
    run(
      client.create(shared.id, 'shared', {
        title: 'No',
        start: '2026-11-25',
        end: '2026-11-26',
        allDay: true,
        busy: true,
      }),
    ),
  ).rejects.toThrow('does not allow adding')
  fake.state.principal = '/999/'
  await expect(run(openICloud(account, client.principalId, fake.fetchDAV))).rejects.toThrow('same iCloud account')
  fake.state.principal = '/123/'
  fake.state.mode = 'partial'
  await expect(read()).rejects.toThrow('incomplete')
  expect(fake.writes).toHaveLength(0)
})

it('isolates unreadable resources, shows a standalone exception read-only, and keeps writes strict', async () => {
  const { fake, client, own } = await setup()
  fake.set('invalid.ics', appointment('No UID').replace('UID:event-uid\r\n', ''))
  fake.set('unknown-zone.ics', appointment('No zone').replace('DTSTART:', 'DTSTART;TZID=Unknown:'))
  fake.set('standalone.ics', appointment('One instance', 'RECURRENCE-ID:20261125T090000Z'))
  // An invitation to two occurrences of someone else's series: two events with no main event.
  const second = appointment('Second instance', 'RECURRENCE-ID:20261126T090000Z')
  fake.set(
    'two.ics',
    appointment('First instance', 'RECURRENCE-ID:20261125T090000Z').replace(
      'END:VEVENT',
      `END:VEVENT\r\n${second.slice(second.indexOf('BEGIN:VEVENT'), second.indexOf('END:VCALENDAR')).trimEnd()}`,
    ),
  )
  fake.set('valid:1,2=3%25.ics', appointment('Valid resource'))
  const found = await run(client.read(own.id, own.id, range))
  expect(found.unreadable).toEqual(['invalid.ics', 'unknown-zone.ics'])
  expect(
    found.events.map(({ title, editable }) => [title, editable] as const).toSorted(([a], [b]) => a.localeCompare(b)),
  ).toEqual([
    ['First instance', false],
    ['One instance', false],
    ['Second instance', false],
    ['Valid resource', true],
  ])
  expect(new Set(found.events.map(({ id }) => id)).size).toBe(4)
  expect(found.events.find(({ title }) => title === 'One instance')).toMatchObject({
    deletable: false,
    replyable: false,
  })
  await expect(run(client.delete(own.id, 'standalone.ics', 'this', undefined, '"3"'))).rejects.toThrow('invalid')
  expect(fake.writes).toHaveLength(0)
})

it('requests a snapshot when a collection delta is truncated', async () => {
  const { fake, client, own } = await setup()
  fake.state.sync = true
  fake.state.truncateDelta = true
  await expect(run(client.sync(own.id, own.id, range, 'fixture-1'))).resolves.toBeNull()
})

it('checks the displayed revision and the fresh ETag, then preserves unrelated calendar data', async () => {
  const { fake, client, own, first } = await setup()
  const extended = [
    'X-APPLE-TRAVEL-DURATION:PT15M',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Reminder',
    'TRIGGER:-PT9M',
    'END:VALARM',
  ]
  fake.set('one.ics', appointment('Original', ...extended))
  const event = await first()
  expect(event).toMatchObject({ uid: 'event-uid', id: 'one.ics', title: 'Original', reminders: [9] })
  fake.set('one.ics', appointment('External edit', ...extended))
  await expect(run(client.update(own.id, rename(event, 'Stale edit')))).rejects.toMatchObject({ status: 412 })
  await expect(run(client.delete(own.id, event.id, 'this', undefined, event.revision))).rejects.toMatchObject({
    status: 412,
  })
  expect(fake.writes).toHaveLength(0)
  fake.state.race = true
  await expect(run(client.update(own.id, rename(await first(), 'Racing edit')))).rejects.toMatchObject({ status: 412 })
  expect(fake.writes).toHaveLength(1)
  expect((await first()).title).toBe('Newer version')
  const fresh = await first()
  await run(client.update(own.id, rename(fresh, 'New title')))
  const saved = fake.resources.get('one.ics')?.body
  expect(saved).toBe(appointment('New title', ...extended).trimEnd())
  const updated = await first()
  await run(client.delete(own.id, updated.id, 'this', undefined, updated.revision))
  expect(fake.resources.size).toBe(0)
})

it('reconciles a lost create and imports with a stable UID without copying scheduling data', async () => {
  const { fake, client, own } = await setup()
  const fields = { title: 'New event', start: '2026-11-25', end: '2026-11-26', allDay: true, busy: true }
  fake.state.loseWrite = true
  const created = await run(client.create(own.id, own.id, fields))
  expect(created).toMatchObject(fields)
  expect(fake.writes).toHaveLength(1)
  expect(fake.writes[0]?.condition).toBe('*')
  const imported = { ...fields, uid: 'keep-file-uid', guests: 2, organizer: 'other@example.test' }
  await run(client.create(own.id, own.id, fields, imported, true))
  await run(client.create(own.id, own.id, fields, imported, true))
  expect(fake.resources.size).toBe(2)
  const bodies = [...fake.resources.values()].map(({ body }) => body).join('')
  expect(bodies).toContain('UID:keep-file-uid')
  expect(bodies).not.toMatch(/^(ORGANIZER|ATTENDEE)/mu)
})

it('does not confirm or retry a lost create when only the UID matches on read-back', async () => {
  const { fake, client, own } = await setup()
  fake.state.loseWrite = 'changed'
  await expect(
    run(
      client.create(own.id, own.id, {
        title: 'Intended event',
        start: '2026-11-25',
        end: '2026-11-26',
        allDay: true,
        busy: true,
      }),
    ),
  ).rejects.toThrow('may have applied')
  expect(fake.writes).toHaveLength(1)
})

type RenameIntent = Extract<Parameters<ICloudClient['prepareOrdinary']>[2], { kind: 'update' }>

async function prepareQueuedRename(): Promise<
  Setup & {
    event: CalendarEvent
    intent: RenameIntent
    prepared: Effect.Success<ReturnType<ICloudClient['prepareOrdinary']>>
    attempt: NonNullable<Parameters<ICloudClient['prepareOrdinary']>[3]>
  }
> {
  const env = await setup()
  env.fake.set('one.ics', appointment('Original'))
  const event = await env.first()
  const intent = { kind: 'update' as const, uid: 'event-uid', change: rename(event, 'Queued title') }
  const prepared = await run(env.client.prepareOrdinary(env.own.id, event.sourceId, intent))
  assert.ok(prepared.attempt)
  return { ...env, event, intent, prepared, attempt: prepared.attempt }
}

it('checks a queued edit against its original identity and never resends a journaled mutation', async () => {
  const { fake, client, own, event, intent, prepared, attempt } = await prepareQueuedRename()
  fake.state.loseWrite = true
  await expect(run(prepared.run)).resolves.toMatchObject({ title: 'Queued title' })
  const restarted = await run(openICloud(account, client.principalId, fake.fetchDAV))
  const check = await run(restarted.prepareOrdinary(own.id, event.sourceId, intent, attempt))
  await expect(run(check.run)).resolves.toMatchObject({ title: 'Queued title' })
  fake.set('one.ics', appointment('External edit', 'ORGANIZER:mailto:host@example.test'))
  const changed = await run(restarted.prepareOrdinary(own.id, event.sourceId, intent, attempt))
  await expect(run(changed.run)).rejects.toThrow('may have applied')
  expect(fake.writes).toHaveLength(1)
})

it('sends an edit again under its condition when the event is still at the revision it was made on', async () => {
  const { fake, client, own, first, event, intent, prepared, attempt } = await prepareQueuedRename()
  fake.state.refuseNextWrite = 503
  await expect(run(prepared.run)).rejects.toThrow('did not apply')
  const recheck = await run(client.prepareOrdinary(own.id, event.sourceId, intent, attempt))
  await expect(run(recheck.run)).rejects.toThrow('did not apply')
  expect(fake.writes).toHaveLength(1)
  const again = await run(client.prepareOrdinary(own.id, event.sourceId, intent))
  await expect(run(again.run)).resolves.toMatchObject({ title: 'Queued title' })
  expect(fake.writes.map(({ condition }) => condition)).toEqual([event.revision, event.revision])
  expect((await first()).title).toBe('Queued title')
})

it('never sends a create again when the event is missing: it may have been deleted elsewhere', async () => {
  const { fake, client, own } = await setup()
  const fields = {
    title: 'Queued create',
    start: '2026-11-25T09:00:00Z',
    end: '2026-11-25T10:00:00Z',
    allDay: false,
    busy: true,
  }
  const intent = { kind: 'create' as const, uid: 'new-uid', sourceId: `icloud:me/${own.id}`, fields }
  const prepared = await run(client.prepareOrdinary(own.id, intent.sourceId, intent))
  assert.ok(prepared.attempt)
  fake.state.refuseNextWrite = 503
  await expect(run(prepared.run)).rejects.toThrow('may have applied')
  const recheck = await run(client.prepareOrdinary(own.id, intent.sourceId, intent, prepared.attempt))
  await expect(run(recheck.run)).rejects.toThrow('may have applied')
  expect(fake.writes).toHaveLength(1)
})

it('does not send a mutation after the caller interrupts a request during the precondition read', async () => {
  const { fake, own, first } = await setup()
  fake.set('one.ics', appointment('Original'))
  const event = await first()
  const entered = Promise.withResolvers<null>()
  const release = Promise.withResolvers<null>()
  const exited = Promise.withResolvers<null>()
  const send: typeof fetch = async (url, init) => {
    // oxlint-disable-next-line vitest/no-conditional-in-test -- Hold only the precondition read.
    if (init?.method === 'GET') {
      const answer = await fake.fetchDAV(url, { ...init, signal: null })
      entered.resolve(null)
      await release.promise
      return answer
    }
    return fake.fetchDAV(url, init)
  }
  const client = await run(openICloud(account, undefined, send))
  const action = Effect.runFork(
    client.update(own.id, rename(event, 'Cancelled')).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          exited.resolve(null)
        }),
      ),
    ),
  )
  await entered.promise
  await Effect.runPromise(Fiber.interrupt(action))
  release.resolve(null)
  await exited.promise
  expect(fake.writes).toHaveLength(0)
})

it('refuses queued changes after loss of permissions or a change of event kind or identity', async () => {
  const { fake, client, own, first } = await setup(true)
  fake.set('one.ics', appointment('Original'))
  const event = await first()
  assert.ok(event.revision !== undefined)
  const intent = { kind: 'delete' as const, uid: 'event-uid', id: event.id, revision: event.revision }
  fake.state.personalReadOnly = true
  await expect(run(client.prepareOrdinary(own.id, event.sourceId, intent))).rejects.toThrow('no longer allows')
  fake.state.personalReadOnly = false

  const replacements = [
    appointment('Organizer added', 'ORGANIZER:mailto:calendar@example.test'),
    appointment('Attendee added', 'ATTENDEE:mailto:guest@example.test'),
    appointment('Now a series', 'RRULE:FREQ=DAILY;COUNT=2'),
    appointment('Different identity').replace('UID:event-uid', 'UID:different-uid'),
  ]
  for (const body of replacements) {
    // Independently check identity and event type even if a server reuses an ETag.
    fake.resources.set('one.ics', { tag: event.revision, body })
    // oxlint-disable-next-line no-await-in-loop -- Every iteration replaces the same resource.
    await expect(run(client.prepareOrdinary(own.id, event.sourceId, intent))).rejects.toMatchObject({ status: 412 })
  }
  expect(fake.writes).toHaveLength(0)
})

it('keeps meetings read-only without server scheduling and refuses guest-free writes to them', async () => {
  const { fake, client, own, first } = await setup()
  fake.set(
    'invite.ics',
    appointment('Invitation', 'ORGANIZER:mailto:host@example.test', 'ATTENDEE:mailto:alias@example.test'),
  )
  const event = await first()
  expect(event).toMatchObject({ response: 'pending', replyable: false, editable: false, deletable: false })
  await expect(run(client.respond(own.id, event.id, 'accepted', 'this', undefined, event.revision))).rejects.toThrow(
    'cannot send',
  )
  await expect(run(client.delete(own.id, event.id, 'this', true, event.revision))).rejects.toThrow('cannot be changed')
  await expect(run(client.update(own.id, rename(event, 'Not mine')))).rejects.toThrow('cannot be changed')
  expect(fake.writes).toHaveLength(0)
})

it('replies only as a discovered attendee, protects against stale intent, and does not send a second PUT', async () => {
  const { fake, client, own, first } = await setup(true)
  const extra = [
    'ORGANIZER:mailto:host@example.test',
    'ATTENDEE;PARTSTAT=ACCEPTED:mailto:someone@example.test',
    'ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:alias@example.test',
    'SEQUENCE:4',
    'X-APPLE-RETAIN:some value',
  ]
  fake.set('invite.ics', appointment('Invitation', ...extra))
  fake.state.reply = false
  const denied = await first()
  expect(denied).toMatchObject({ response: 'pending', replyable: false })
  await expect(run(client.respond(own.id, denied.id, 'accepted', 'this', undefined, denied.revision))).rejects.toThrow(
    'cannot send',
  )
  fake.state.reply = true
  const old = await first()
  expect(old).toMatchObject({ response: 'pending', replyable: true, editable: false })
  fake.set('invite.ics', appointment('New meeting time', ...extra))
  await expect(run(client.respond(own.id, old.id, 'accepted', 'this', undefined, old.revision))).rejects.toMatchObject({
    status: 412,
  })
  expect(fake.writes).toHaveLength(0)
  fake.state.loseWrite = true
  const event = await first()
  await run(client.respond(own.id, event.id, 'maybe', 'this', undefined, event.revision))
  expect((await first()).response).toBe('maybe')
  const updated = await first()
  await run(client.respond(own.id, updated.id, 'maybe', 'this', undefined, updated.revision))
  expect(fake.writes).toHaveLength(1)
  expect(fake.writes[0]?.body).toBe(
    appointment('New meeting time', ...extra)
      .trimEnd()
      .replace('NEEDS-ACTION', 'TENTATIVE'),
  )
  fake.set('invite.ics', appointment('Ambiguous', ...extra, `ATTENDEE:mailto:${EMAIL_ICLOUD}`))
  const ambiguous = await first()
  await expect(
    run(client.respond(own.id, ambiguous.id, 'accepted', 'this', undefined, ambiguous.revision)),
  ).rejects.toThrow('cannot answer')
  expect(fake.writes).toHaveLength(1)
})

it('keeps the original recurrence key across DST and moved exceptions, and deletes only the chosen occurrence', async () => {
  const { fake, client, own } = await setup()
  const fields = {
    title: 'Daily in Berlin',
    start: '2027-03-26T08:00:00Z',
    end: '2027-03-26T09:00:00Z',
    allDay: false,
    busy: true,
  }
  await run(
    client.create(own.id, own.id, fields, {
      ...fields,
      uid: 'dst-example',
      guests: 0,
      timeZone: 'Europe/Berlin',
      series: {
        lines: ['RRULE:FREQ=DAILY;COUNT=7'],
        rule: { unit: 'day', interval: 1, count: 7 },
        moved: 0,
        skipped: [],
      },
    }),
  )
  const entry = [...fake.resources][0]
  assert.ok(entry, 'Series was not created')
  const [name, { body }] = entry
  expect(body).toContain('VTIMEZONE')
  expect(body).toContain('DTSTART;TZID=Europe/Berlin:20270326T090000')
  const override = (key: string, actual: string, summary: string): string =>
    [
      'BEGIN:VEVENT',
      /UID:[^\r\n]+/u.exec(body)?.[0],
      `RECURRENCE-ID:${key}`,
      `DTSTART:${actual}00Z`,
      `DTEND:${actual}59Z`,
      `SUMMARY:${summary}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
  // One original slot is after the query range. Both overrides share the same displayed time.
  fake.set(
    name,
    body
      .replace('END:VCALENDAR', override('20270331T070000Z', '20270328T1000', 'Moved in'))
      .replace('END:VCALENDAR', override('20270327T080000Z', '20270328T1000', 'Same start'))
      .replace('END:VCALENDAR', override('20270328T070000Z', '20270401T1000', 'Moved out')),
  )
  const read = async (): Promise<CalendarEvent[]> =>
    (
      await run(
        client.read(own.id, own.id, {
          start: new Date('2027-03-26T00:00:00Z'),
          end: new Date('2027-03-30T00:00:00Z'),
        }),
      )
    ).events
  const before = await read()
  expect(before.map(({ start, title }) => [start, title])).toEqual([
    ['2027-03-28T10:00:00.000Z', 'Moved in'],
    ['2027-03-28T10:00:00.000Z', 'Same start'],
    ['2027-03-26T08:00:00.000Z', 'Daily in Berlin'],
    ['2027-03-29T07:00:00.000Z', 'Daily in Berlin'],
  ])
  const moved = before[0]
  const normal = before[3]
  assert.ok(moved)
  assert.ok(normal)
  expect(moved.id).toBe(`${name}/2027-03-31T07:00:00.000Z`)
  await run(client.update(own.id, rename(normal, 'Edited one')))
  const refreshed = (await read()).find(({ id }) => id === moved.id)
  // The answer is lost: the read-back shows the exclusion, but iCloud did not acknowledge the write.
  fake.state.loseWrite = true
  expect(await run(client.delete(own.id, moved.id, 'this', undefined, refreshed?.revision))).toBe(false)
  expect((await read()).map(({ title }) => title)).toEqual(['Same start', 'Edited one', 'Daily in Berlin'])
  expect(fake.resources.get(name)?.body).toContain('EXDATE;TZID=Europe/Berlin:20270331T090000')
  expect(fake.writes.every(({ method }) => method === 'PUT')).toBe(true)
})

it('writes the correct wall time before a clock change', async () => {
  const { fake, client, own } = await setup()
  const fields = {
    title: 'Pacific series',
    start: '2027-03-14T03:00:00Z',
    end: '2027-03-14T04:00:00Z',
    allDay: false,
    busy: true,
  }
  const created = await run(
    client.create(own.id, own.id, fields, {
      ...fields,
      uid: 'pacific',
      guests: 0,
      timeZone: 'America/Los_Angeles',
      series: {
        lines: ['RRULE:FREQ=WEEKLY;COUNT=2'],
        rule: { unit: 'week', interval: 1, count: 2 },
        moved: 0,
        skipped: [],
      },
    }),
  )
  expect(created.start).toBe('2027-03-14T03:00:00.000Z')
  expect(fake.writes[0]?.body).toContain('DTSTART;TZID=America/Los_Angeles:20270313T190000')
})

it('requires explicit notification consent when an organizer removes the last guest', async () => {
  const { fake, client, own, first } = await setup(true)
  const fields = {
    title: 'Meeting',
    start: '2026-11-25T09:00:00Z',
    end: '2026-11-25T10:00:00Z',
    allDay: false,
    busy: true,
  }
  await run(client.create(own.id, own.id, { ...fields, notifyGuests: true, guests: ['guest@example.test'] }))
  const event = await first()
  const change = rename(event, 'Empty meeting')
  const previous = { ...change.previous, guests: ['guest@example.test'] }
  const noGuests = { ...change.fields, guests: [] }
  await expect(run(client.update(own.id, { ...change, previous, fields: noGuests }))).rejects.toThrow(
    'cannot be changed',
  )
  await run(client.update(own.id, { ...change, previous, fields: { ...noGuests, notifyGuests: true } }))
  expect(fake.writes).toHaveLength(2)
  expect(fake.writes[1]?.body).not.toContain('ATTENDEE')
  expect(fake.writes[1]?.body).toContain(`ORGANIZER:mailto:${EMAIL_ICLOUD}`)
  const updated = await first()
  await run(client.delete(own.id, updated.id, 'this', true, updated.revision))
  expect(fake.resources.size).toBe(0)
})

it('replies to one occurrence without changing the rest, then changes the series default without touching the separate answer', async () => {
  const { fake, client, own, read } = await setup(true)
  fake.set(
    'series.ics',
    appointment(
      'Daily invitation',
      'RRULE:FREQ=DAILY;COUNT=4',
      'ORGANIZER:mailto:host@example.test',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:alias@example.test',
    ),
  )
  const [first, second] = await read()
  assert.ok(first)
  assert.ok(second)
  await run(client.respond(own.id, second.id, 'declined', 'this', undefined, second.revision))
  const saved = fake.resources.get('series.ics')
  assert.ok(saved)
  const moved = [
    'BEGIN:VEVENT',
    'UID:event-uid',
    'RECURRENCE-ID:20261127T090000Z',
    'DTSTART:20261127T110000Z',
    'DTEND:20261127T120000Z',
    'SUMMARY:Moved invitation',
    'ORGANIZER:mailto:host@example.test',
    'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:alias@example.test',
    'END:VEVENT',
  ].join('\r\n')
  fake.set('series.ics', saved.body.replace('END:VCALENDAR', `${moved}\r\nEND:VCALENDAR`))
  const revised = (await read()).find(({ title }) => title === 'Moved invitation')
  assert.ok(revised)
  expect(revised.response).toBe('pending')
  await run(client.respond(own.id, revised.id, 'accepted', 'all', undefined, revised.revision))
  const replies = await read()
  expect(replies.filter(({ response }) => response === 'declined').map(({ id }) => id)).toEqual([second.id])
  expect(replies.filter(({ response }) => response === 'accepted')).toHaveLength(3)
})

it('moves with a source precondition and no overwrite, and checks both calendars after a lost response', async () => {
  const { fake, client, own, archive, first } = await setup(true)
  fake.set('one.ics', appointment('Source'))
  fake.set(
    'archive/one.ics',
    icsEvent('other-uid', 'Existing destination', '2026-11-25T08:00:00Z', '2026-11-25T09:00:00Z'),
  )
  fake.state.move = false
  const event = await first()
  expect(event.movable).toBe(false)
  await expect(run(client.move(own.id, event.id, archive.id, event.revision))).rejects.toThrow('do not allow')
  expect(fake.writes).toHaveLength(0)
  fake.state.move = true
  await expect(run(client.move(own.id, event.id, archive.id, event.revision))).rejects.toMatchObject({ status: 412 })
  expect(fake.resources.get('one.ics')?.body).toContain('SUMMARY:Source')
  expect(fake.resources.get('archive/one.ics')?.body).toContain('SUMMARY:Existing destination')
  fake.resources.delete('archive/one.ics')
  fake.state.loseWrite = true
  await run(client.move(own.id, event.id, archive.id, event.revision))
  expect(fake.resources.has('one.ics')).toBe(false)
  expect(fake.resources.get('archive/one.ics')?.body).toContain('SUMMARY:Source')
  expect(fake.writes.map(({ method }) => method)).toEqual(['MOVE', 'MOVE'])
})

/** A weekly series of four, from 25 November at 09:00. */
const weekly = (...extra: string[]): string =>
  icsEvent(
    'weekly-uid',
    'Weekly',
    '2026-11-25T09:00:00Z',
    '2026-11-25T10:00:00Z',
    'RRULE:FREQ=WEEKLY;COUNT=4',
    ...extra,
  )

it('reads an occurrence the series skips as cancelled, and one it no longer makes for another reason as unknown', async () => {
  const { fake, client, own } = await setup()
  const slot = '2026-12-02T09:00:00.000Z'
  const read = async (): Promise<string> => (await run(client.originalFacts(own.id, own.id, `weekly.ics/${slot}`))).kind
  fake.set('weekly.ics', weekly())
  expect(await read()).toBe('found')
  fake.set('weekly.ics', weekly('EXDATE:20261202T090000Z'))
  expect(await read()).toBe('cancelled')
  // The whole series moved half an hour: that occurrence is not made any more, but nobody cancelled it.
  fake.set('weekly.ics', weekly().replace('DTSTART:20261125T090000Z', 'DTSTART:20261125T093000Z'))
  expect(await read()).toBe('unknown')
  // Not there at all: deleted, or no longer shared; until the real-account checks tell them apart, unknown.
  expect((await run(client.originalFacts(own.id, own.id, 'gone.ics'))).kind).toBe('unknown')
})

it.each([
  ['same date', '2026-11-25T10:00:00Z', '2026-11-25T11:00:00Z', '20261128T100000Z', '2026-11-28T10:00:00.000Z'],
  ['next date', '2026-11-26T09:00:00Z', '2026-11-26T10:00:00Z', '20261129T090000Z', '2026-11-29T09:00:00.000Z'],
])('keeps the event count when moving an UNTIL series to the %s', async (_label, start, end, until, last) => {
  const { fake, client, own, first, read } = await setup()
  fake.set('until.ics', appointment('Ends in November', 'RRULE:FREQ=DAILY;UNTIL=20261128T090000Z'))
  const event = await first()
  const change = rename(event, event.title)
  await run(client.update(own.id, { ...change, scope: 'all', fields: { ...change.fields, start, end } }))
  const occurrences = await read()
  expect(occurrences).toHaveLength(4)
  expect(occurrences.at(-1)?.start).toBe(last)
  expect(fake.writes[0]?.body).toContain(`UNTIL=${until}`)
})

it('moves an all-day UNTIL series and refuses shifting a BYMONTHDAY series to another day', async () => {
  const { fake, client, own, first, read } = await setup()
  fake.set(
    'allday-until.ics',
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:allday-until',
      'SUMMARY:Retreat',
      'DTSTART;VALUE=DATE:20261125',
      'DTEND;VALUE=DATE:20261126',
      'RRULE:FREQ=DAILY;UNTIL=20261127',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'),
  )
  const event = await first()
  const change = rename(event, event.title)
  await run(
    client.update(own.id, {
      ...change,
      scope: 'all',
      fields: { ...change.fields, start: '2026-11-26', end: '2026-11-27', allDay: true },
    }),
  )
  expect((await read()).map(({ start }) => start)).toEqual(['2026-11-26', '2026-11-27', '2026-11-28'])
  expect(fake.writes[0]?.body).toContain('UNTIL=20261128')

  fake.resources.clear()
  fake.set('monthly.ics', appointment('Rent', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=25'))
  const monthly = await first()
  const moved = rename(monthly, monthly.title)
  await expect(
    run(
      client.update(own.id, {
        ...moved,
        scope: 'all',
        fields: { ...moved.fields, start: '2026-11-26T09:00:00Z', end: '2026-11-26T10:00:00Z' },
      }),
    ),
  ).rejects.toThrow('fixes which days')
})
