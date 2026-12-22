import type { Page } from '@playwright/test'

import type { AskedBlocks } from '../src/shared/api'
import { calendarEvents, EMAIL, expect, signIn, test, timedEvent, today } from './app'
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

test('remembers Keep them even when offline and unable to remove the block tags', async ({ google, page }) => {
  const ids = ['early', 'midday', 'late']
  calendarOf(google, EMAIL).push(...ids.map((id, i) => timedEvent(id, id, 11 + i, 12 + i)))
  await signIn(page)
  await Promise.all(ids.map(async (id) => block(page, id)))
  for (const id of ids) original(google, id).status = 'cancelled'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const held = async (): Promise<AskedBlocks> => page.evaluate(async () => window.e2eCalendar.heldBlocks())
  const { count, batch } = await held()
  expect(count).toBe(3)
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
    blockLinks: [
      { source: { sourceId: PRIMARY, id: 'lunch' }, target: { sourceId: TEAM, id: 'old-block' }, mode: 'busy' },
    ],
  })

  test('are tagged at the start, and follow their event from then on', async ({ page, google }) => {
    calendarOf(google, 'team').push({ ...timedEvent('old-block', 'Busy', 12, 13) })
    await signIn(page)
    await expect.poll(() => tagOf(onlyOnTeam(google))?.['mycal-id']).toBe('lunch')

    Object.assign(original(google, 'lunch'), { start: { dateTime: today(16) }, end: { dateTime: today(17) } })
    await expect.poll(() => onlyOnTeam(google).start.dateTime).toBe(today(16))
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
