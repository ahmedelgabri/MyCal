import type { Page } from '@playwright/test'

import type { AskedBlocks } from '../src/shared/api'
import {
  calendarEvents,
  EMAIL,
  expect,
  installE2eCalendar,
  onTauri,
  profileSql,
  signIn,
  test,
  timedEvent,
  today,
} from './app'
import type { FakeEvent, FakeGoogle } from './fake-google'

/** The account's main calendar and its second one, as MyCal names them. */
const PRIMARY = `google:${EMAIL}/${EMAIL}`
const TEAM = `google:${EMAIL}/team`

const calendarOf = (google: FakeGoogle, id: string): FakeEvent[] =>
  google.calendars.find((calendar) => calendar.id === id)?.events ?? []

/** The original's event, by its ID, on the main calendar. */
function original(google: FakeGoogle, id: string): FakeEvent {
  const found = calendarOf(google, EMAIL).find((event) => event.id === id)
  if (!found) throw new Error(`No event ${id}`)
  return found
}

const tagOf = (event: FakeEvent): Record<string, string> | undefined => event.extendedProperties?.private

/** The blocks on Team made from the event with this ID, by the tag on each. */
const blocksOf = (google: FakeGoogle, id: string): FakeEvent[] =>
  calendarOf(google, 'team').filter((event) => tagOf(event)?.['mycal-id'] === id)

/** "Block on…" through the main process, as the dialog asks it. */
async function block(page: Page, id: string, mode: 'busy' | 'details' = 'busy'): Promise<void> {
  await page.evaluate(
    async ({ wanted, primary, team, as, start, end }) => {
      const { events } = await window.e2eCalendar.events(start, end)
      const event = events.find((one) => one.sourceId === primary && one.id === wanted)
      if (!event) throw new Error(`No event ${wanted} to block`)
      const { title, busy, allDay, start: from, end: until } = event
      await window.e2eCalendar.blockEvent(
        { sourceId: primary, id: wanted },
        { title, busy, allDay, start: from, end: until },
        team,
        as,
      )
    },
    { wanted: id, primary: PRIMARY, team: TEAM, as: mode, start: today(0), end: today(23, 59) },
  )
}

/** The one event on Team: a test that expects one fails here when there is none. */
function onlyOnTeam(google: FakeGoogle): FakeEvent {
  const [found] = calendarOf(google, 'team')
  if (!found) throw new Error('No event on Team')
  return found
}

test('keeps the block dialog in place when selecting calendars down a long list', async ({ page, google }) => {
  for (let i = 0; i < 20; i += 1) {
    const id = `travel-${i}`
    google.calendars.push({ id, summary: `Travel ${i}`, backgroundColor: '#008800', accessRole: 'owner', events: [] })
  }
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Block on…' }).click()
  const dialog = page.getByRole('dialog')
  const title = dialog.getByRole('heading', { name: 'Block “Standup”' })
  await dialog.getByText('Team', { exact: true }).click()
  await dialog.getByText('Travel 19').click()
  await expect(dialog.getByRole('button', { name: 'Block on 2 calendars' })).toBeVisible()
  await expect(title).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Tab')
  await expect(title).toBeInViewport({ ratio: 1 })
})

test('previews what Team receives before saving a block', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('review', 'Design review', 15, 16),
    location: 'Room 4',
    description: 'Bring the draft',
  })
  await signIn(page)
  await calendarEvents(page, 'Design review').click()
  await page.getByRole('button', { name: 'Block on…' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Team', { exact: true }).click()
  const preview = dialog.getByRole('group', { name: 'Preview on Team' })
  await expect(preview).toContainText('Busy')
  await expect(preview).not.toContainText(/Design review|Room 4|Bring the draft/u)
  await dialog.getByRole('radio', { name: 'Details' }).click()
  await expect(preview).toContainText('Design review')
  await expect(preview).toContainText('Room 4')
  await expect(preview).toContainText('Bring the draft')
  await dialog.getByRole('radio', { name: 'Busy' }).click()
  await expect(preview).not.toContainText(/Design review|Room 4|Bring the draft/u)
  expect(calendarOf(google, 'team')).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Block on 1 calendar' }).click()
  await expect.poll(() => blocksOf(google, 'review').map((event) => event.summary)).toEqual(['Busy'])
})

test('moves a block with its event, puts back a change made to the block, and deletes it when the event is cancelled', async ({
  page,
  google,
}) => {
  await signIn(page)
  await block(page, 'standup', 'details')
  await expect.poll(() => blocksOf(google, 'standup').map((event) => event.summary)).toEqual(['Standup'])

  // The organizer moves the meeting in Google Calendar.
  Object.assign(original(google, 'standup'), { start: { dateTime: today(14) }, end: { dateTime: today(15) } })
  await expect.poll(() => blocksOf(google, 'standup')[0]?.start.dateTime).toBe(today(14))

  // Someone renames the block itself: the original wins.
  onlyOnTeam(google).summary = 'Mine now'
  await expect.poll(() => blocksOf(google, 'standup')[0]?.summary).toBe('Standup')

  original(google, 'standup').status = 'cancelled'
  await expect.poll(() => blocksOf(google, 'standup')).toEqual([])
  expect(google.writes.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('an exact Google 410, not a 404, removes the block of a recurring occurrence once', async ({ google, page }) => {
  const meeting = original(google, 'standup')
  meeting.recurringEventId = 'series'
  meeting.originalStartTime = meeting.start
  await signIn(page)
  await block(page, meeting.id)
  const target = onlyOnTeam(google)
  expect(tagOf(target)?.['mycal-slot']).toBe(meeting.start.dateTime)

  // Disappearing from the list and returning 404 on the exact read still leaves the deletion unconfirmed.
  const events = calendarOf(google, EMAIL)
  events.splice(events.indexOf(meeting), 1)
  const refresh = async (): Promise<number | undefined> =>
    page.evaluate(async () => {
      await window.e2eCalendar.refresh()
      return (await window.e2eCalendar.syncStatus()).blocks
    })
  const deletes = (): string[] => google.writes.filter(({ method }) => method === 'DELETE').map(({ path }) => path)
  await expect.poll(refresh).toBe(1)
  expect(deletes()).toEqual([])
  expect(onlyOnTeam(google)).toBe(target)

  google.gone.add(`${EMAIL}/${meeting.id}`)
  await expect.poll(refresh).toBeUndefined()
  await refresh()
  expect(calendarOf(google, 'team')).toHaveLength(0)
  expect(deletes()).toEqual([`/calendars/team/events/${target.id}`])
})

test('confirms a lost create answer without making a second block', async ({ google, page }) => {
  await signIn(page)
  google.loseAnswers = 1
  await block(page, 'standup')
  await page.evaluate(async () => window.e2eCalendar.refresh())
  expect(blocksOf(google, 'standup')).toHaveLength(1)
  expect(google.writes.filter(({ method }) => method === 'POST')).toHaveLength(1)
})

test('stops updating a block with guests and resumes when it is a plain event again', async ({ google, page }) => {
  await signIn(page)
  await block(page, 'standup', 'details')
  const target = onlyOnTeam(google)
  target.attendees = [{ email: 'guest@example.com' }]
  original(google, 'standup').summary = 'Rescheduled'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const stopped = async (): Promise<string | undefined> =>
    page.evaluate(
      async ({ start, end, team }) => {
        const { events } = await window.e2eCalendar.events(start, end)
        return events.find((event) => event.sourceId === team)?.blockStopped
      },
      { start: today(0), end: today(23, 59), team: TEAM },
    )
  await expect.poll(stopped).toBe('changed')
  expect(target.summary).toBe('Standup')
  expect(google.writes.filter(({ method }) => method === 'PATCH')).toEqual([])
  delete target.attendees
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect.poll(() => target.summary).toBe('Rescheduled')
  await expect.poll(stopped).toBeUndefined()
})

if (onTauri) {
  test('a block that survived a delete waits for a decision instead of another DELETE', async ({ google, page }) => {
    await signIn(page)
    await block(page, 'standup')
    // The edit makes the first conditional DELETE fail. A replay would now succeed.
    google.beforeWrite = () => {
      onlyOnTeam(google).summary = 'Changed elsewhere'
    }
    original(google, 'standup').status = 'cancelled'
    const refresh = async (): Promise<void> => page.evaluate(async () => window.e2eCalendar.refresh())
    await refresh()
    await refresh()
    await expect(page.getByRole('dialog', { name: 'MyCal wants to delete 1 block' })).toBeVisible()
    await refresh()
    await page.getByRole('button', { name: 'Keep them' }).click()
    await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(0)
    expect(onlyOnTeam(google).summary).toBe('Changed elsewhere')
    expect(google.writes.filter(({ method }) => method === 'DELETE')).toHaveLength(1)
  })

  const loseDeleteAnswer = async (page: Page, google: FakeGoogle): Promise<void> => {
    await signIn(page)
    await block(page, 'standup')
    // The request arrives, but neither its answer nor a follow-up read gets through.
    google.loseAnswers = 1
    google.beforeWrite = () => {
      delete google.beforeWrite
      google.offline = true
    }
    original(google, 'standup').status = 'cancelled'
    await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(0)
    await expect.poll(async () => page.evaluate(async () => (await window.e2eCalendar.syncStatus()).blocks)).toBe(1)
  }

  test('a lost automatic delete answer is kept only until a read confirms it', async ({
    app,
    google,
    page,
    launchApp,
  }) => {
    await loseDeleteAnswer(page, google)
    await app.close()

    // Even several days later and without either cache, the journal still knows of the delete.
    profileSql(
      app,
      `UPDATE block_deletes SET data=json_set(data,'$.at',1); DELETE FROM block_seen; DELETE FROM events;`,
    )
    const restarted = await launchApp()
    try {
      const windowPage = await restarted.firstWindow()
      await windowPage.evaluate(installE2eCalendar)
      await windowPage.evaluate(async () => window.e2eCalendar.refresh())
      expect(await windowPage.evaluate(async () => (await window.e2eCalendar.syncStatus()).blocks)).toBe(1)
      // A 404 from an inaccessible share isn't a tombstone either.
      const team = google.calendars.pop()
      if (team?.id !== 'team') throw new Error('Missing fixture calendar')
      google.offline = false
      await windowPage.evaluate(async () => window.e2eCalendar.refresh())
      expect(await windowPage.evaluate(async () => (await window.e2eCalendar.syncStatus()).blocks)).toBe(1)
      google.calendars.push(team)
      await windowPage.evaluate(async () => window.e2eCalendar.listAccounts())
      await windowPage.evaluate(async () => window.e2eCalendar.refresh())
    } finally {
      await restarted.close()
    }
    expect(google.writes.filter(({ method }) => method === 'DELETE')).toHaveLength(1)
  })
}

test('remembers Keep them even when offline and unable to remove the block tags', async ({ google, page }) => {
  const ids = ['early', 'midday', 'late']
  calendarOf(google, EMAIL).push(...ids.map((id, i) => timedEvent(id, id, 11 + i, 12 + i)))
  await signIn(page)
  await Promise.all(ids.map(async (id) => block(page, id)))
  const held = async (): Promise<AskedBlocks> => page.evaluate(async () => window.e2eCalendar.heldBlocks())
  // A check of the new blocks can still run. If it saw only some of the originals cancelled, it would delete
  // those blocks without asking, because the guard starts at three. A refresh only starts a check, but an
  // answer waits for the one that runs, also when there is nothing to answer yet.
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const { batch: none } = await held()
  await page.evaluate(async (key) => window.e2eCalendar.answerHeldBlocks('keep', key), none)
  for (const id of ids) original(google, id).status = 'cancelled'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect.poll(async () => (await held()).count).toBe(3)
  const { batch } = await held()
  google.offline = true
  const unfinished = await page.evaluate(async (key) => window.e2eCalendar.answerHeldBlocks('keep', key), batch)
  google.offline = false
  expect(unfinished).toBe(0)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  expect((await held()).count).toBe(0)
  expect(calendarOf(google, 'team')).toHaveLength(3)
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toEqual([])
})

test('keeps following the original after it moves to another calendar', async ({ page, google }) => {
  google.calendars.push({
    id: 'travel',
    summary: 'Travel',
    backgroundColor: '#0b8043',
    accessRole: 'owner',
    events: [],
  })
  await signIn(page)
  await block(page, 'standup', 'details')
  await page.evaluate(
    async ({ from, to, start }) => window.e2eCalendar.moveEvent({ sourceId: from, id: 'standup' }, start, to),
    { from: PRIMARY, to: `google:${EMAIL}/travel`, start: today(9, 30) },
  )
  const moved = calendarOf(google, 'travel')[0]
  if (!moved) throw new Error('The original did not move')
  moved.summary = 'Moved standup'
  await expect.poll(() => blocksOf(google, 'standup').map((event) => event.summary)).toEqual(['Moved standup'])
})

test.describe('blocks made before the engine', () => {
  test.use({
    // A two-object array passed directly to use() is a Playwright fixture/options tuple.
    blockLinks: async ({}, use) =>
      use([
        { source: { sourceId: PRIMARY, id: 'standup' }, target: { sourceId: TEAM, id: 'contested' }, mode: 'busy' },
        { source: { sourceId: PRIMARY, id: 'lunch' }, target: { sourceId: TEAM, id: 'old-block' }, mode: 'busy' },
      ]),
  })

  test('a conflicting migration does not stop another block from being tagged and following', async ({
    page,
    google,
  }) => {
    const contested = timedEvent('contested', 'Busy', 9, 10)
    const other = timedEvent('old-block', 'Busy', 12, 13)
    calendarOf(google, 'team').push(contested, other)
    // Change the first block after each read, so its If-Match fails.
    google.beforeWrite = () => {
      contested.summary += '!'
    }
    await signIn(page)
    await expect.poll(() => tagOf(other)?.['mycal-id']).toBe('lunch')
    expect(tagOf(contested)).toBeUndefined()

    Object.assign(original(google, 'lunch'), { start: { dateTime: today(16) }, end: { dateTime: today(17) } })
    await expect.poll(() => other.start.dateTime).toBe(today(16))
  })
})

test('does not delete an event whose ID holds another event now, nor the blocks of the one it knew', async ({
  page,
  google,
}) => {
  await signIn(page)
  await block(page, 'standup')
  await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(1)
  // Another event took over the ID since MyCal stored it.
  google.replaced.add('standup')
  await page.evaluate(
    async ({ primary, start, from, until }) => {
      const { events } = await window.e2eCalendar.events(from, until)
      const shown = events.find((event) => `${event.sourceId} ${event.id}` === `${primary} standup`)
      // As the window does: with the UID of the event it shows.
      return window.e2eCalendar.deleteEvent(primary, 'standup', start, 'this', undefined, shown?.revision, shown?.uid)
    },
    { primary: PRIMARY, start: today(9, 30), from: today(0), until: today(23, 59) },
  )
  await expect(page.locator('#toast')).toContainText('The event changed at Google')
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toEqual([])
  expect(blocksOf(google, 'standup')).toHaveLength(1)
})

test('does not delete an event when the window does not say which one it showed', async ({ page, google }) => {
  await signIn(page)
  await block(page, 'standup')
  await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(1)
  await expect(
    page.evaluate(async ({ primary, start }) => window.e2eCalendar.deleteEvent(primary, 'standup', start, 'this'), {
      primary: PRIMARY,
      start: today(9, 30),
    }),
  ).rejects.toThrow('MyCal cannot tell which event this was')
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toEqual([])
  expect(blocksOf(google, 'standup')).toHaveLength(1)
})
