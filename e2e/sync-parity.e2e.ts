import { calendarEvents, createEvent, day, EMAIL, expect, signIn, test, timedEvent, today } from './app'

const source = (id: string): string => `google:${EMAIL}/${id}`

test('a confirmed Google delete stays gone when the next list fails, without hiding other calendars', async ({
  page,
  google,
}) => {
  google.calendars[1]?.events.push(timedEvent('review', 'Team review', 14, 15))
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await expect(calendarEvents(page, 'Team review')).toBeVisible()

  const range = { start: today(0), end: today(23) }
  const standup = await page.evaluate(async ({ start, end }) => {
    const { events } = await window.e2eCalendar.events(start, end)
    return events.find((event) => event.id === 'standup')
  }, range)
  if (standup?.uid === undefined) throw new Error('No Standup to delete')
  // The DELETE itself has reached Google and will get its 204. Only subsequent requests fail.
  google.beforeWrite = () => {
    google.offline = true
  }
  await page.evaluate(
    async ({ sourceId, id, start, revision, uid }) =>
      window.e2eCalendar.deleteEvent(sourceId, id, start, 'this', undefined, revision, uid),
    standup,
  )
  await expect.poll(() => google.writes.map((write) => write.method)).toEqual(['DELETE'])
  expect(google.offline).toBe(true)
  expect(google.calendars[0]?.events.map((event) => event.summary)).toEqual(['Lunch'])

  // The pending delete alone hides Standup. Once settled, the old list is no longer covered, so
  // neither of its rows can stand in for the failed read. The other calendar is still covered.
  const read = async (): Promise<{ titles: string[]; errors: string[] }> =>
    page.evaluate(async ({ start, end }) => {
      const { events, errors } = await window.e2eCalendar.events(start, end)
      return { titles: events.map((event) => event.title), errors: errors.map((error) => error.sourceId) }
    }, range)
  const offline = { titles: ['Team review'], errors: [source(EMAIL)] }
  await expect.poll(read).toEqual(offline)
  await expect(calendarEvents(page, 'Lunch')).toHaveCount(0)
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)
  await expect(calendarEvents(page, 'Team review')).toBeVisible()
  expect(await read()).toEqual(offline)

  google.offline = false
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect.poll(read).toEqual({ titles: ['Lunch', 'Team review'], errors: [] })
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)
  expect(google.writes).toHaveLength(1)
})

test('a cold Google list keeps provider order within a calendar before the store sorts it', async ({
  page,
  google,
}) => {
  await signIn(page)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const date = day(1095)
  for (const [id, hour] of [
    ['z1234', 18],
    ['q1234', 10],
    ['a1234', 10],
  ] as const) {
    google.calendars[0]?.events.push({
      id,
      summary: id,
      start: { dateTime: `${date}T${hour}:00:00Z` },
      end: { dateTime: `${date}T${hour + 1}:00:00Z` },
    })
  }
  const read = async (): Promise<string[]> =>
    page.evaluate(
      async (when) =>
        (await window.e2eCalendar.events(`${when}T00:00:00Z`, `${when}T23:00:00Z`)).events.map((e) => e.id),
      date,
    )
  expect(await read()).toEqual(['z1234', 'q1234', 'a1234'])
  expect(await read()).toEqual(['a1234', 'q1234', 'z1234'])
})

test('a primary Google write reaches the server while Team on the same account is still loading', async ({
  page,
  google,
}) => {
  await signIn(page)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const date = day(1095)
  const gate = Promise.withResolvers<void>()
  let started = false
  google.beforeEventList = async (id, query) => {
    if (id === 'team' && query.get('timeMin')?.startsWith(date) === true) {
      started = true
      await gate.promise
    }
  }
  const view = page.evaluate(async (when) => window.e2eCalendar.events(`${when}T00:00:00Z`, `${when}T23:00:00Z`), date)
  try {
    await expect.poll(() => started).toBe(true)
    await page.evaluate(async (input) => window.e2eCalendar.createEvent(input.source, input.fields), {
      source: source(EMAIL),
      fields: { title: 'Unrelated', start: today(14), end: today(15), allDay: false, busy: true },
    })
    await expect.poll(() => google.writes).toMatchObject([{ method: 'POST', body: { summary: 'Unrelated' } }])
  } finally {
    gate.resolve()
  }
  await view
  expect(google.writes).toHaveLength(1)
})

test('an uncached Google view requests all calendars together and keeps both events and errors in calendar order', async ({
  page,
  google,
}) => {
  for (const id of ['design', 'planning', 'travel', 'office']) {
    google.calendars.push({ id, summary: id, backgroundColor: '#008800', accessRole: 'owner', events: [] })
  }
  // Outside the store's fill window, and in the opposite order by start time.
  const date = day(1095)
  for (const [index, calendar] of google.calendars.entries()) {
    calendar.events.push({
      id: 'appointment',
      summary: calendar.id,
      start: { dateTime: `${date}T${16 - index}:00:00Z` },
      end: { dateTime: `${date}T${17 - index}:00:00Z` },
    })
  }
  await signIn(page)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  google.refusedLists.add('team')
  google.refusedLists.add('travel')
  const gates = new Map(google.calendars.map(({ id }) => [id, Promise.withResolvers<void>()]))
  const started = new Set<string>()
  google.beforeEventList = async (id, query) => {
    if (query.get('timeMin')?.startsWith(date) !== true) return
    started.add(id)
    await gates.get(id)?.promise
  }

  // No list can finish until all six have arrived. Release in reverse, also on assertion failure.
  const view = page.evaluate(async (when) => window.e2eCalendar.events(`${when}T00:00:00Z`, `${when}T23:00:00Z`), date)
  try {
    await expect.poll(() => started.size).toBe(gates.size)
  } finally {
    for (const gate of [...gates.values()].toReversed()) gate.resolve()
  }
  const { events, errors } = await view
  expect(events.map((event) => event.sourceId)).toEqual([EMAIL, 'design', 'planning', 'office'].map(source))
  expect(errors).toEqual([
    { sourceId: source('team'), message: 'Google Calendar: List refused: team (error 403)' },
    { sourceId: source('travel'), message: 'Google Calendar: List refused: travel (error 403)' },
  ])
})

test('a successful calendar list sends an offline Google creation without a manual refresh', async ({
  page,
  google,
}) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  google.offline = true
  await createEvent(page, 'Waiting')
  const state = async (): Promise<string> => page.evaluate(async () => (await window.e2eCalendar.syncStatus()).state)
  await expect.poll(state).toBe('offline')
  const waiting = calendarEvents(page, 'Waiting')
  await expect(waiting).toHaveClass(/is-saving/u)
  expect(google.writes).toHaveLength(0)

  google.offline = false
  const listed = await page.evaluate(async () => window.e2eCalendar.listAccounts(false))
  expect(listed.errors).toEqual([])
  await expect.poll(state).toBe('ok')
  await expect.poll(() => google.writes).toMatchObject([{ method: 'POST', body: { summary: 'Waiting' } }])
  await expect(waiting).not.toHaveClass(/is-saving/u)
  await expect(waiting).toHaveCount(1)
  expect(google.writes).toHaveLength(1)
})

test('a refused Google import reports the event and sync error, then the next import clears the error', async ({
  page,
  google,
}) => {
  await signIn(page)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const changes = await page.evaluateHandle(() => {
    const answers: { state: string; message: string }[] = []
    window.calendarBridge.onSyncStatus(({ state, message }) => {
      answers.push({ state, message })
    })
    return answers
  })
  // The two events of one file are sent in order. Don't let a background list clear the error
  // instead of the second write, or depend on catching the brief error by polling the current state.
  const gate = Promise.withResolvers<void>()
  google.beforeWrite = () => {
    google.eventListGate = gate.promise
    google.refuseImports = google.writes.length === 0
  }
  try {
    const result = await page.evaluate(
      async ({ id, start, end }) => {
        const events = ['First', 'Second'].map((title) => ({
          title,
          uid: `${title}@example.com`,
          guests: 0,
          start,
          end,
          allDay: false,
          busy: true,
        }))
        return window.e2eCalendar.importEvents(id, events, [])
      },
      { id: source(EMAIL), start: today(14), end: today(15) },
    )
    const message = 'Google Calendar: Import refused (error 403)'
    expect(result).toEqual({ imported: 1, failed: [{ title: 'First', message }] })
    await expect
      .poll(async () => changes.jsonValue())
      .toEqual([
        { state: 'error', message },
        { state: 'ok', message: '' },
      ])
    expect(await page.evaluate(async () => (await window.e2eCalendar.syncStatus()).state)).toBe('ok')
  } finally {
    gate.resolve()
  }
  await expect(calendarEvents(page, 'Second')).toBeVisible()
  await expect(calendarEvents(page, 'First')).toHaveCount(0)
})
