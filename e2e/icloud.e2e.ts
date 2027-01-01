import path from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'

import type { Page } from '@playwright/test'

import type { CalendarApi } from '../src/shared/api'
import type { CalendarEvent, EventFields } from '../src/shared/types'
import {
  accountFlow,
  calendarEvents,
  clickMenuItem,
  onTauri,
  copied,
  day,
  deleteEvent,
  EMAIL,
  expect,
  openEditEvent,
  openNewEvent,
  pick,
  signIn,
  timedEvent,
  today,
} from './app'
import { EMAIL_ICLOUD, PASSWORD_ICLOUD, icsEvent } from './fake-icloud'
import { afterRestart, directSignIn, test } from './icloud'
import type { DesktopApp } from './webkit'

const buildCommit = process.env['MAIN_VITE_COMMIT'] ?? 'local build'

test('keeps local colors for iCloud and people across calendar list refreshes', async ({ page, google }) => {
  await directSignIn(page)
  await signIn(page)
  google.people.push({
    id: 'guest@example.test',
    summary: 'Guest',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: true,
    events: [],
  })
  const colors = await page.evaluate(async () => {
    const api = window.e2eCalendar
    await api.lookUpPerson('guest@example.test', true)
    const { accounts } = await api.listAccounts()
    const cloud = accounts.find((account) => account.provider === 'icloud')?.calendars[0]
    const guest = accounts.flatMap((account) => account.calendars).find((calendar) => calendar.person)
    if (!cloud || !guest) throw new Error('Missing calendars')
    await api.setCalendarColor(cloud.id, '#123456')
    await api.setCalendarColor(guest.id, '#abcdef')
    const refreshed = (await api.listAccounts()).accounts.flatMap((account) => account.calendars)
    return [cloud, guest].map(({ id }) => refreshed.find((calendar) => calendar.id === id)?.color)
  })
  expect(colors).toEqual(['#123456', '#abcdef'])
})

test('connects direct iCloud alongside Google, keeps a complete cache and reconnects the same principal', async ({
  app,
  page,
  dav,
  google,
}) => {
  dav.set('personal.ics', icsEvent('personal-uid', 'Direct appointment', today(10), today(11)))
  await page.locator('#add-account').click()
  const flow = accountFlow(page)
  await flow.getByRole('button', { name: /^iCloud, with an app-specific password/u }).click()
  await flow.getByLabel('Apple Account email').fill(EMAIL_ICLOUD)
  await flow.getByLabel('App-specific password').fill(PASSWORD_ICLOUD)
  await flow.getByRole('button', { name: 'Connect to iCloud' }).click()
  await expect(flow.getByRole('group', { name: EMAIL_ICLOUD })).toBeVisible()
  await flow.getByRole('button', { name: 'Show 2 calendars' }).click()
  await expect(flow).toBeHidden()
  await signIn(page)
  await Promise.all(
    ['Standup', 'Direct appointment'].map(async (title) => expect(calendarEvents(page, title)).toBeVisible()),
  )

  google.people.push({
    id: 'shared@example.test',
    summary: 'Shared on Google',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: true,
    events: [timedEvent('google-shared', 'Colleague on Google', 15, 16)],
  })
  const person = page.getByLabel("Person's mail address")
  await person.fill('shared@example.test')
  await person.press('Enter')
  await expect(calendarEvents(page, 'Colleague on Google')).toBeVisible()

  dav.resources.clear()
  dav.state.mode = 'partial'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect(calendarEvents(page, 'Direct appointment')).toBeVisible()

  dav.state.mode = 'revoked'
  await page.evaluate(async () => window.e2eCalendar.listAccounts())
  await expect(page.getByText(`${EMAIL_ICLOUD} is signed out.`)).toBeVisible()
  dav.state.mode = 'ok'
  dav.state.principal = '/345/'
  const warning = page.getByRole('button', { name: `Reconnect ${EMAIL_ICLOUD}` })
  await warning.scrollIntoViewIfNeeded()
  const beforeHover = await warning.boundingBox()
  await warning.hover()
  await expect(page.getByRole('button', { name: `Import events into ${EMAIL_ICLOUD}` })).toBeVisible()
  expect(await warning.boundingBox()).toEqual(beforeHover)
  await warning.click()
  const reconnect = page.getByRole('dialog', { name: 'Reconnect iCloud' })
  await reconnect.getByLabel('App-specific password').fill(PASSWORD_ICLOUD)
  await reconnect.getByRole('button', { name: 'Connect to iCloud' }).click()
  await expect(reconnect.getByRole('alert')).toContainText('same iCloud account')
  await expect(reconnect.getByLabel('App-specific password')).toHaveValue('')
  dav.state.principal = '/123/'
  await reconnect.getByLabel('App-specific password').fill(PASSWORD_ICLOUD.replaceAll('-', ''))
  await reconnect.getByRole('button', { name: 'Connect to iCloud' }).click()
  await expect(reconnect).toBeHidden()
  await expect(calendarEvents(page, 'Direct appointment')).toHaveCount(0)

  const invalid = await page.evaluate(async (password) => {
    try {
      await window.e2eCalendar.connectICloud({ nested: password } as unknown as string, password)
      return ''
    } catch (error) {
      return String(error)
    }
  }, PASSWORD_ICLOUD)
  expect(invalid).toContain('Invalid iCloud sign-in details')
  expect(invalid).not.toContain(PASSWORD_ICLOUD)
  await clickMenuItem(app, 'copy-debug-info')
  await expect(page.locator('#toast')).toContainText('Debug info copied')
  const report = await copied(app)
  expect(report).toMatch(onTauri ? /^MyCal Next: \d+\.\d+\.\d+(?:-next\.\d+)?$/mu : /^MyCal: \d+\.\d+\.\d+$/mu)
  expect(report).toContain(`Commit: ${buildCommit}`)
  expect(report).toContain('Google calendars: 3')
  expect(report).toContain('iCloud accounts: 1')
  expect(report).toContain('iCloud calendars: 2')
  expect(report).not.toContain(EMAIL_ICLOUD)
  expect(report).not.toContain(PASSWORD_ICLOUD)
  expect(report).not.toContain('/123/calendars/')
})

test('never queues an iCloud invitation or sends it without confirmation', async ({ page, dav }) => {
  await directSignIn(page)
  const create = async (notifyGuests: boolean): ReturnType<CalendarApi['createEvent']> =>
    page.evaluate(
      async (fields) => {
        const { accounts } = await window.e2eCalendar.listAccounts(true)
        const calendar = accounts.flatMap((account) => account.calendars).find((c) => c.title === 'Direct Personal')
        if (!calendar) throw new Error('Missing calendar')
        return window.e2eCalendar.createEvent(calendar.id, fields)
      },
      {
        title: 'Meeting',
        start: today(13),
        end: today(14),
        allDay: false,
        busy: true,
        guests: ['guest@example.test'],
        notifyGuests,
      },
    )
  dav.state.mode = 'lost-options'
  const listed = await page.evaluate(async () => window.e2eCalendar.listAccounts())
  expect(
    listed.accounts.flatMap((account) => account.calendars).find((c) => c.title === 'Direct Personal')?.canInvite,
  ).toBe(true)
  dav.state.mode = 'offline'
  await expect(create(true)).rejects.toThrow()
  dav.state.mode = 'ok'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect(create(false)).rejects.toThrow(/invitations/u)
  expect(dav.writes).toEqual([])
  const event = await create(true)
  expect(event.pending).not.toBe(true)
  expect(dav.writes).toHaveLength(1)
  expect(dav.resources.get(event.id)?.body).toContain('mailto:guest@example.test')
})

test('persists an ordinary create, edit and delete across an offline restart', async ({
  app,
  launchApp,
  page,
  pageErrors,
  dav,
}) => {
  dav.set('cached.ics', icsEvent('cached-uid', 'Cached appointment', today(12), today(13)))
  dav.set('remove.ics', icsEvent('remove-uid', 'Offline removal', today(14), today(15)))
  await directSignIn(page)
  const edit = await openEditEvent(page, 'Cached appointment')
  dav.state.mode = 'offline'
  await edit.getByPlaceholder('Add title').fill('Offline rename')
  await edit.getByRole('button', { name: 'Save' }).click()
  const waiting = calendarEvents(page, 'Offline rename')
  await expect(waiting).toHaveClass(/is-saving/u)
  await waiting.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Edit…' })).toHaveCount(0)
  await deleteEvent(page, 'Offline removal')
  const form = await openNewEvent(page)
  await pick(form, 'Calendar', 'Direct Personal')
  await form.getByPlaceholder('Add title').fill('Offline create')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(calendarEvents(page, 'Offline create')).toBeVisible()
  await app.close()

  await afterRestart(launchApp, pageErrors, async (offline) => {
    await expect(calendarEvents(offline, 'Offline rename')).toBeVisible()
    await expect(calendarEvents(offline, 'Offline create')).toBeVisible()
    await expect(calendarEvents(offline, 'Offline removal')).toHaveCount(0)
    dav.state.mode = 'ok'
    await offline.evaluate(async () => window.e2eCalendar.refresh())
    await expect
      .poll(() => dav.writes)
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({ method: 'PUT', name: 'cached.ics', condition: '"1"' }),
          expect.objectContaining({ method: 'DELETE', name: 'remove.ics', condition: '"2"' }),
          expect.objectContaining({ method: 'PUT', condition: '*' }),
        ]),
      )
    expect(dav.writes).toHaveLength(3)
    expect(dav.resources.get('cached.ics')?.body).toContain('SUMMARY:Offline rename')
    expect(dav.resources.has('remove.ics')).toBe(false)
    await expect(calendarEvents(offline, 'Offline create')).toHaveCount(1)
  })
})

test('does not recreate a missing event after an uncertain iCloud create', async ({ page, dav }) => {
  await directSignIn(page)
  dav.state.refuseNextWrite = 503
  const form = await openNewEvent(page)
  await pick(form, 'Calendar', 'Direct Personal')
  await form.getByPlaceholder('Add title').fill('Unconfirmed create')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => dav.writes.length).toBeGreaterThanOrEqual(1)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  expect(dav.writes).toHaveLength(1)
  await expect(calendarEvents(page, 'Unconfirmed create')).toHaveCount(0)
})

test('retries a throttled ordinary write under the original precondition', async ({ page, dav }) => {
  dav.set('retry.ics', icsEvent('retry-uid', 'Retry appointment', today(12), today(13)))
  await directSignIn(page)
  const edit = await openEditEvent(page, 'Retry appointment')
  dav.state.refuseNextWrite = 429
  await edit.getByPlaceholder('Add title').fill('Renamed after throttle')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => dav.writes.length).toBeGreaterThanOrEqual(1)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const saved = calendarEvents(page, 'Renamed after throttle')
  await expect(saved).toBeVisible()
  await expect(saved).not.toHaveClass(/is-saving/u)
  expect(dav.resources.get('retry.ics')?.body).toContain('SUMMARY:Renamed after throttle')
  expect(dav.writes.map(({ condition }) => condition)).toEqual(['"1"', '"1"'])
})

/** Observe the store without making an events request that would itself refill the view. */
function stored(app: DesktopApp, query: string, ...args: string[]): SQLOutputValue | undefined {
  const db = new DatabaseSync(path.join(app.profile, 'events.db'), { readOnly: true })
  try {
    return db.prepare(query).get(...args)?.value
  } finally {
    db.close()
  }
}

async function syncICloud(page: Page): Promise<void> {
  await directSignIn(page)
  await page.evaluate(async () => {
    await window.e2eCalendar.listAccounts()
    await window.e2eCalendar.refresh()
  })
}

const view = async (page: Page, start = today(0), end = today(23)): ReturnType<CalendarApi['events']> =>
  page.evaluate(async (range) => window.e2eCalendar.events(range.start, range.end), { start, end })

const createGoogle = async (page: Page): Promise<void> => {
  await page.evaluate(async (input) => window.e2eCalendar.createEvent(input.source, input.fields), {
    source: `google:${EMAIL}/${EMAIL}`,
    fields: { title: 'Unrelated', start: today(16), end: today(17), allDay: false, busy: true },
  })
}

test('manual refresh requests the full iCloud range during a Google write', async ({ page, google, dav }) => {
  await signIn(page)
  await syncICloud(page)
  const longReports = (): number =>
    dav.ranges.filter(({ start, end }) => start < day(-60).replaceAll('-', '') && end > day(180).replaceAll('-', ''))
      .length
  dav.ranges.length = 0
  await page.evaluate(async () => window.e2eCalendar.refresh())
  expect(longReports()).toBeGreaterThanOrEqual(2)
  const gate = Promise.withResolvers<void>()
  let started = false
  google.beforeWrite = () => {
    started = true
  }
  google.writeGate = gate.promise
  await createGoogle(page)
  try {
    await expect.poll(() => started).toBe(true)
    dav.ranges.length = 0
    await page.locator('#sync-status').click()
    await expect.poll(longReports).toBeGreaterThanOrEqual(2)
    expect(google.writes).toHaveLength(0)
  } finally {
    gate.resolve()
  }
  await expect(page.locator('#sync-status')).toHaveAttribute('aria-busy', 'false')
  expect(google.writes).toMatchObject([{ method: 'POST' }])
})

test('an iCloud block check does not delay an unrelated Google creation', async ({ app, page, google, dav }) => {
  await signIn(page)
  dav.set('version.ics', icsEvent('version', 'Original title', today(10), today(11)))
  await syncICloud(page)
  const { events } = await view(page)
  const original = events.find((e) => e.title === 'Standup')
  if (!original) throw new Error('Missing Standup')
  const target = member(events, 'version.ics').sourceId
  await page.evaluate(async (input) => window.e2eCalendar.blockEvent(input.key, input.previous, input.target, 'busy'), {
    key: { sourceId: original.sourceId, id: original.id },
    previous: fieldsOf(original),
    target,
  })
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const gate = dav.stallReports()
  const refresh = page.evaluate(async () => window.e2eCalendar.refresh())
  try {
    await gate.started
    await editEvent(page, original, { start: today(12), end: today(13) })
    await expect.poll(() => google.writes.map((w) => w.method)).toEqual(['PATCH'])
    await expect.poll(() => stored(app, 'SELECT count(*) AS value FROM pending_writes')).toBe(0)
    await createGoogle(page)
    await expect.poll(() => google.writes.map((w) => w.method)).toEqual(['PATCH', 'POST'])
  } finally {
    gate.release()
  }
  await refresh
  expect(google.writes).toHaveLength(2)
})

test('a Google write today does not empty a completed distant list while iCloud is still reading', async ({
  app,
  page,
  google,
  dav,
}) => {
  await signIn(page)
  await syncICloud(page)
  const date = day(1095)
  const id = 'distantmeeting'
  google.calendars[0]?.events.push({
    id,
    summary: 'Distant meeting',
    start: { dateTime: `${date}T12:00:00Z` },
    end: { dateTime: `${date}T13:00:00Z` },
  })
  const gate = dav.stallReports()
  const pending = view(page, `${date}T00:00:00Z`, `${date}T23:00:00Z`)
  try {
    await gate.started
    await expect.poll(() => stored(app, 'SELECT count(*) AS value FROM events WHERE id = ?', id)).toBe(1)
    await page.evaluate(async ({ source, fields }) => window.e2eCalendar.createEvent(source, fields), {
      source: `google:${EMAIL}/${EMAIL}`,
      fields: { title: 'Today', start: today(14), end: today(15), allDay: false, busy: true },
    })
    await expect.poll(() => google.writes.map((write) => write.method)).toEqual(['POST'])
    await expect.poll(() => stored(app, 'SELECT count(*) AS value FROM pending_writes')).toBe(0)
  } finally {
    gate.release()
  }
  const { events, errors } = await pending
  expect(errors).toEqual([])
  expect(events.map((event) => event.id)).toEqual([id])
})

function member(events: CalendarEvent[], id: string): CalendarEvent {
  const found = events.find((event) => event.id === id && event.sourceId.startsWith('icloud:'))
  if (!found) throw new Error(`Missing iCloud event ${id}`)
  return found
}

const fieldsOf = ({ title, start, end, busy, allDay }: CalendarEvent): EventFields => ({
  title,
  start,
  end,
  busy,
  allDay,
})

async function editEvent(page: Page, event: CalendarEvent, changes: Partial<EventFields>): Promise<void> {
  const { id, sourceId, revision } = event
  const previous = {
    ...fieldsOf(event),
    guests: event.guests?.filter((g) => g.self !== true && g.email !== '').map((g) => g.email),
  }
  await page.evaluate(async (change) => window.e2eCalendar.updateEvent(change), {
    id,
    sourceId,
    revision,
    previous,
    fields: { ...previous, ...changes },
    scope: 'this' as const,
  })
}

test('a refused queued iCloud edit invalidates the view immediately and keeps the write issue', async ({
  app,
  page,
  dav,
}) => {
  dav.state.sync = true
  dav.set('race.ics', icsEvent('race', 'Original title', today(10), today(11)))
  await syncICloud(page)
  await expect(calendarEvents(page, 'Original title')).toBeVisible()
  const event = member((await view(page)).events, 'race.ics')
  const freshness = (): SQLOutputValue | undefined =>
    stored(app, 'SELECT max(fetched_at) AS value FROM held WHERE source_id = ?', event.sourceId)
  expect(freshness()).toBeGreaterThan(0)

  // Hold back even the next periodic poll: it must not be what retires the old revision.
  const gate = dav.stallReports('next-write')
  try {
    dav.state.race = true
    await editEvent(page, event, { title: 'My version' })
    await expect
      .poll(() =>
        stored(
          app,
          "SELECT count(*) AS value FROM pending_writes WHERE json_extract(data, '$.icloud.failure') IS NOT NULL",
        ),
      )
      .toBe(1)
    expect(freshness()).toBe(0)
  } finally {
    gate.release()
  }
  await expect(calendarEvents(page, 'Newer version')).toBeVisible()
  const { events, errors } = await view(page)
  expect(member(events, event.id)).toMatchObject({ title: 'Newer version', revision: '"2"' })
  expect(errors.filter((error) => error.writeIssue !== undefined)).toMatchObject([{ sourceId: event.sourceId }])
  expect(dav.writes).toMatchObject([{ method: 'PUT', condition: '"1"' }])
})

test('an iCloud edit after a delta evicts the distant view still checks the displayed revision online', async ({
  app,
  page,
  dav,
}) => {
  dav.state.sync = true
  const date = day(900)
  const name = 'distant.ics'
  dav.set(name, icsEvent('distant', 'Far away', `${date}T08:00:00Z`, `${date}T09:00:00Z`))
  await syncICloud(page)
  const event = member((await view(page, `${date}T00:00:00Z`, `${date}T23:59:59Z`)).events, name)
  const cached = (): SQLOutputValue | undefined =>
    stored(
      app,
      "SELECT json_extract(data, '$.revision') AS value FROM events WHERE source_id = ? AND id = ?",
      event.sourceId,
      event.id,
    )
  expect(cached()).toBe('"1"')
  // The next delta re-expands only the retained months. The editor still holds this exact event.
  dav.touch(name)
  await expect.poll(cached).toBeUndefined()
  expect(dav.resources.get(name)?.tag).toBe(event.revision)
  await editEvent(page, event, { title: 'Saved online' })
  expect(dav.resources.get(name)?.body).toContain('SUMMARY:Saved online')
  await expect(editEvent(page, event, { title: 'Stale edit' })).rejects.toThrow(/event changed/u)
  expect(dav.writes).toMatchObject([{ method: 'PUT', name, condition: event.revision }])
})

for (const { route, response } of [
  { route: 'queued', response: 'acknowledged' },
  { route: 'queued', response: 'lost' },
  { route: 'queued', response: 'lost across restart' },
  { route: 'direct', response: 'acknowledged' },
  { route: 'direct', response: 'lost' },
]) {
  test(`only an acknowledged iCloud delete removes a Google block: ${route}, reply ${response}`, async ({
    app,
    page,
    google,
    dav,
    launchApp,
    pageErrors,
  }) => {
    await signIn(page)
    // An organizer's meeting must be deleted directly, never queued.
    const direct = route === 'direct'
    const meeting = direct ? [`ORGANIZER:mailto:${EMAIL_ICLOUD}`, 'ATTENDEE:mailto:guest@example.test'] : []
    dav.set('original.ics', icsEvent('original', 'Original title', today(10), today(11), ...meeting))
    await syncICloud(page)
    const event = member((await view(page)).events, 'original.ics')
    const { sourceId, id } = event
    await page.evaluate(async ({ key, fields, target }) => window.e2eCalendar.blockEvent(key, fields, target, 'busy'), {
      key: { sourceId, id },
      fields: fieldsOf(event),
      target: `google:${EMAIL}/team`,
    })
    const team = google.calendars.find((cal) => cal.id === 'team')
    expect(team?.events).toMatchObject([{ summary: 'Busy' }])
    const blockId = team?.events[0]?.id
    const restart = response === 'lost across restart'
    const acknowledged = response === 'acknowledged'
    dav.state.loseWrite = restart ? 'offline' : !acknowledged
    await page.evaluate(
      async ({ original, notify }) =>
        window.e2eCalendar.deleteEvent(
          original.sourceId,
          original.id,
          original.start,
          'this',
          notify,
          original.revision,
          original.uid,
        ),
      { original: event, notify: direct },
    )
    await expect.poll(() => dav.resources.has(event.id)).toBe(false)
    if (restart) {
      await app.close()
      expect(
        stored(
          app,
          "SELECT count(*) AS value FROM pending_writes WHERE json_extract(data, '$.icloud.attempt') IS NOT NULL",
        ),
      ).toBe(1)
      dav.state.mode = 'ok'
      await afterRestart(launchApp, pageErrors, async (reopened) =>
        reopened.evaluate(async () => window.e2eCalendar.refresh()),
      )
    } else {
      await page.evaluate(async () => window.e2eCalendar.refresh())
    }
    expect(stored(app, 'SELECT count(*) AS value FROM pending_writes')).toBe(0)
    expect(dav.writes).toMatchObject([{ method: 'DELETE', name: event.id, condition: event.revision }])
    expect(google.writes.filter((write) => write.method === 'DELETE')).toHaveLength(acknowledged ? 1 : 0)
    expect(team?.events.map((block) => block.id)).toEqual(acknowledged ? [] : [blockId])
  })
}

function zonedEvent(
  uid: string,
  rules: string[],
  zone: string,
  start: string,
  end: string,
  ...extra: string[]
): string {
  const prefix = zone === '' ? '' : `;TZID=${zone}`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DAV stand-in//EN',
    ...rules,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SUMMARY:${uid}`,
    'DTSTAMP:20210320T010000Z',
    `DTSTART${prefix}:${start}`,
    `DTEND${prefix}:${end}`,
    ...extra,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

function seasonalZone(id: string, outlook = false): string[] {
  const eastern = id === 'Eastern Standard Time'
  const summer = eastern ? '-0400' : '+0200'
  const winter = eastern ? '-0500' : '+0100'
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${id}`,
    'BEGIN:STANDARD',
    `DTSTART:${outlook ? '16010101' : '20251026'}T${eastern ? '02' : '03'}0000`,
    `TZOFFSETFROM:${summer}`,
    `TZOFFSETTO:${winter}`,
    `RRULE:FREQ=YEARLY;BYDAY=${eastern ? '1SU;BYMONTH=11' : '-1SU;BYMONTH=10'}`,
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    `DTSTART:${outlook ? '16010101' : '20260329'}T020000`,
    `TZOFFSETFROM:${winter}`,
    `TZOFFSETTO:${summer}`,
    `RRULE:FREQ=YEARLY;BYDAY=${eastern ? '2SU' : '-1SU'};BYMONTH=3`,
    'END:DAYLIGHT',
    'END:VTIMEZONE',
  ]
}

test('Outlook observance anchors do not hide local or UTC iCloud appointments', async ({ page, dav }) => {
  const eastern = 'Eastern Standard Time'
  const europe = 'W. Europe Standard Time'
  for (const zone of [eastern, europe]) {
    dav.set(
      zone === eastern ? 'us.ics' : 'eu.ics',
      zonedEvent(zone, seasonalZone(zone, true), zone, '20270601T090000', '20270601T100000'),
    )
  }
  dav.set('utc.ics', zonedEvent('UTC', seasonalZone(eastern, true), '', '20270601T090000Z', '20270601T100000Z'))
  await syncICloud(page)
  const { events, errors } = await view(page, '2027-06-01T00:00:00Z', '2027-06-02T00:00:00Z')
  expect(errors).toEqual([])
  expect(
    Object.fromEntries(events.filter((e) => e.sourceId.startsWith('icloud:')).map((e) => [e.title, e.start])),
  ).toEqual({
    [eastern]: '2027-06-01T13:00:00.000Z',
    [europe]: '2027-06-01T07:00:00.000Z',
    UTC: '2027-06-01T09:00:00.000Z',
  })
})

const berlin = 'Europe/Berlin'
const daily = 'RRULE:FREQ=DAILY;COUNT=3'

for (const failure of ['offline', 'lost-readback'] as const) {
  test(`a direct iCloud series edit reports ${failure} without resending the edit`, async ({ page, dav }) => {
    dav.set('version.ics', icsEvent('version', 'Original title', today(10), today(11), daily))
    await syncICloud(page)
    const event = (await view(page)).events.find((e) => e.title === 'Original title')
    if (event?.recurring !== true) throw new Error('Missing recurring event')
    await page.evaluate(async () => window.e2eCalendar.refresh())
    const states = await page.evaluateHandle(() => {
      const changes: string[] = []
      window.calendarBridge.onSyncStatus(({ state }) => {
        changes.push(state)
      })
      return changes
    })
    dav.state.mode = failure
    const edit = editEvent(page, event, { title: 'My version' })
    if (failure === 'offline') {
      await expect(edit).rejects.toThrow('No response from iCloud Calendar.')
      expect(await page.evaluate(async () => (await window.e2eCalendar.syncStatus()).state)).toBe('offline')
      expect(dav.writes).toHaveLength(0)
    } else {
      await expect(edit).rejects.toThrow(
        'iCloud may have applied this change. Refresh and check the calendar before trying again.',
      )
      await expect(calendarEvents(page, 'My version')).toBeVisible()
      await expect.poll(async () => states.jsonValue()).toEqual(['error', 'ok'])
      expect(dav.writes).toMatchObject([{ method: 'PUT', condition: '"1"' }])
      expect(dav.resources.get('version.ics')?.body).toContain('SUMMARY:My version')
    }
  })
}

test('the repeated Berlin hour identifies the same iCloud occurrence for display and deletion', async ({
  page,
  dav,
}) => {
  dav.set('fall.ics', zonedEvent('fall', seasonalZone(berlin), berlin, '20271030T023000', '20271030T033000', daily))
  await syncICloud(page)
  const { events } = await view(page, '2027-10-30T00:00:00Z', '2027-11-02T00:00:00Z')
  const rows = events.filter((e) => e.title === 'fall')
  expect(rows.map((e) => e.start)).toEqual([
    '2027-10-30T00:30:00.000Z',
    '2027-10-31T01:30:00.000Z',
    '2027-11-01T01:30:00.000Z',
  ])
  const event = rows[1]
  if (!event) throw new Error('Missing repeated hour')
  await page.evaluate(
    async (e) => window.e2eCalendar.deleteEvent(e.sourceId, e.id, e.start, 'this', undefined, e.revision, e.uid),
    event,
  )
  await expect
    .poll(() => dav.writes)
    .toMatchObject([
      { method: 'PUT', condition: '"1"', body: expect.stringContaining('EXDATE;TZID=Europe/Berlin:20271031T023000') },
    ])
})

test('an iCloud series keeps its local end time across both clock changes and a title edit', async ({ page, dav }) => {
  for (const date of ['20270327', '20271030']) {
    dav.set(`${date}.ics`, zonedEvent(date, seasonalZone(berlin), berlin, `${date}T013000`, `${date}T043000`, daily))
  }
  await syncICloud(page)
  const { events } = await view(page, '2027-03-26T00:00:00Z', '2027-11-02T00:00:00Z')
  const spring = events.find((e) => e.start === '2027-03-28T00:30:00.000Z')
  if (!spring) throw new Error('Missing spring appointment')
  expect(spring.end).toBe('2027-03-28T02:30:00.000Z')
  expect(events.find((e) => e.start === '2027-10-30T23:30:00.000Z')?.end).toBe('2027-10-31T03:30:00.000Z')
  await editEvent(page, spring, { title: 'Renamed' })
  await expect
    .poll(
      async () =>
        (await view(page, '2027-03-28T00:00:00Z', '2027-03-28T06:00:00Z')).events.find((e) => e.title === 'Renamed')
          ?.end,
    )
    .toBe(spring.end)
})

test('iCloud warns instead of guessing missing time zone definitions even for known names', async ({ page, dav }) => {
  for (const name of [berlin, `/${berlin}`]) {
    const uid = name.startsWith('/') ? 'slash' : 'plain'
    dav.set(`${uid}.ics`, zonedEvent(uid, [], name, '20271030T023000', '20271030T033000', daily))
  }
  await syncICloud(page)
  const { events, errors } = await view(page, '2027-10-30T00:00:00Z', '2027-11-02T00:00:00Z')
  expect(events.filter((e) => e.sourceId.startsWith('icloud:'))).toEqual([])
  expect(errors).toMatchObject([{ readWarning: true, message: expect.stringContaining('could not read 2 events') }])
})

test('an embedded iCloud time zone applies to its own series but not another resource with the same TZID', async ({
  page,
  dav,
}) => {
  const zone = [
    'BEGIN:VTIMEZONE',
    'TZID:Office/Example',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0530',
    'TZOFFSETTO:+0530',
    'TZNAME:OFFICE',
    'END:STANDARD',
    'END:VTIMEZONE',
  ]
  const stamp = day(0).replaceAll('-', '')
  const series = (uid: string, rules: string[]): string =>
    zonedEvent(uid, rules, 'Office/Example', `${stamp}T120000`, `${stamp}T130000`, 'RRULE:FREQ=DAILY;COUNT=2')
  dav.set('zone.ics', series('Zoned', zone))
  dav.set('missing.ics', series('Missing', []))
  await syncICloud(page)
  const { events, errors } = await view(page, `${day(0)}T00:00:00Z`, `${day(2)}T00:00:00Z`)
  expect(events.filter((event) => event.sourceId.startsWith('icloud:'))).toMatchObject(
    [day(0), day(1)].map((date) => ({
      title: 'Zoned',
      recurring: true,
      start: `${date}T06:30:00.000Z`,
      end: `${date}T07:30:00.000Z`,
    })),
  )
  expect(errors).toMatchObject([{ readWarning: true, message: expect.stringContaining('could not read 1 event') }])
})

const ownerAttendee = (address: string): string => `ATTENDEE;CN=Owner;PARTSTAT=ACCEPTED:${address}`

test('iCloud guest edits preserve either owner address but refuse an unknown non-mail attendee', async ({
  page,
  dav,
}) => {
  const meeting = (uid: string, address: string): void =>
    dav.set(
      `${uid}.ics`,
      icsEvent(
        uid,
        uid,
        today(10),
        today(11),
        `ORGANIZER:mailto:${EMAIL_ICLOUD}`,
        ownerAttendee(address),
        'ATTENDEE:mailto:one@example.test',
      ),
    )
  meeting('principal', dav.state.principal)
  meeting('email', `mailto:${EMAIL_ICLOUD}`)
  meeting('unknown', '/456/')
  await syncICloud(page)
  const { events } = await view(page)
  const changes = { guests: ['one@example.test', 'two@example.test'], notifyGuests: true }
  await expect(editEvent(page, member(events, 'unknown.ics'), changes)).rejects.toThrow(/safely edit/u)
  expect(dav.writes).toHaveLength(0)
  const addGuest = async (name: string, address: string): Promise<void> => {
    const event = member(events, name)
    expect(event.editable).toBe(true)
    expect(event.guests?.find((g) => g.name === 'Owner')?.self).toBe(true)
    await editEvent(page, event, changes)
    const body = dav.resources.get(name)?.body
    expect(body).toContain(ownerAttendee(address))
    expect(body).toContain('mailto:one@example.test')
    expect(body).toContain('mailto:two@example.test')
  }
  await addGuest('principal.ics', dav.state.principal)
  await addGuest('email.ics', `mailto:${EMAIL_ICLOUD}`)
  expect(dav.writes).toMatchObject([
    { method: 'PUT', name: 'principal.ics', condition: '"1"' },
    { method: 'PUT', name: 'email.ics', condition: '"2"' },
  ])
})

test('unreadable iCloud data warns without hiding readable events or failing the account', async ({ page, dav }) => {
  dav.set('good.ics', icsEvent('good', 'Good', today(9), today(10)))
  dav.set('bad.ics', 'not a calendar')
  await directSignIn(page)
  const result = await page.evaluate(
    async ({ start, end }) => {
      const api = window.e2eCalendar
      await api.listAccounts()
      await api.refresh()
      const { events, errors } = await api.events(start, end)
      return {
        present: events.some((e) => e.title === 'Good'),
        warnings: errors.filter((e) => e.readWarning).map((e) => e.message),
        state: (await api.syncStatus()).state,
      }
    },
    { start: today(0), end: today(23) },
  )
  expect(result).toEqual({
    present: true,
    warnings: ['MyCal could not read 1 event on this iCloud calendar. It may be out of date or missing.'],
    state: 'ok',
  })
})

test('removing an iCloud account forgets its local color override', async ({ page }) => {
  await directSignIn(page)
  const color = async (): Promise<{ id: string; source: string; color: string | undefined }> =>
    page.evaluate(async () => {
      const api = window.e2eCalendar
      const account = (await api.listAccounts()).accounts.find((a) => a.provider === 'icloud')
      const calendar = account?.calendars[0]
      if (!account || !calendar) throw new Error('Missing iCloud account')
      return { id: account.id, source: calendar.id, color: calendar.color }
    })
  const before = await color()
  await page.evaluate(async (id) => window.e2eCalendar.setCalendarColor(id, '#123456'), before.source)
  expect((await color()).color).toBe('#123456')
  await page.evaluate(async (id) => window.e2eCalendar.removeAccount(id), before.id)
  await directSignIn(page)
  expect(await color()).toEqual(before)
})
