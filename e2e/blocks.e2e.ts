import type { Page } from '@playwright/test'

import { AFTER_UNDO, calendarEvents, EMAIL, expect, signIn, test, timedEvent, today } from './app'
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

const tagOf = (event: FakeEvent): Record<string, string> | undefined =>
  (event.extendedProperties as { private?: Record<string, string> } | undefined)?.private

/** The blocks on Team made from the event with this ID, by the tag on each. */
const blocksOf = (google: FakeGoogle, id: string): FakeEvent[] =>
  calendarOf(google, 'team').filter((event) => tagOf(event)?.['mycal-id'] === id)

/** "Block on…" through the main process, as the dialog asks it. */
async function block(page: Page, ids: string[], mode: 'busy' | 'details' = 'busy'): Promise<void> {
  await page.evaluate(
    async ({ wanted, primary, team, as, start, end }) => {
      const { events } = await window.e2eCalendar.events(start, end)
      const chosen = events.filter((event) => event.sourceId === primary && wanted.includes(event.id))
      await Promise.all(
        chosen.map(async ({ id, title, busy, allDay, start: from, end: until }) =>
          window.e2eCalendar.blockEvent(
            { sourceId: primary, id },
            { title, busy, allDay, start: from, end: until },
            team,
            as,
          ),
        ),
      )
    },
    { wanted: ids, primary: PRIMARY, team: TEAM, as: mode, start: today(0), end: today(23, 59) },
  )
}

/** The one event on Team: a test that expects one fails here when there is none. */
function onlyOnTeam(google: FakeGoogle): FakeEvent {
  const [found] = calendarOf(google, 'team')
  if (!found) throw new Error('No event on Team')
  return found
}

test('moves a block with its event, puts back a change made to the block, and deletes it when the event is cancelled', async ({
  page,
  google,
}) => {
  await signIn(page)
  await block(page, ['standup'], 'details')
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

test('marks a block that someone gave a guest, and no longer moves it', async ({ page, google }) => {
  await signIn(page)
  await block(page, ['standup'])
  await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(1)

  onlyOnTeam(google).attendees = [{ email: 'guest@example.com', responseStatus: 'needsAction' }]
  // The block stands behind its event, so the event carries the mark too.
  await expect(page.locator('.is-stopped:not(.is-block)')).toBeVisible()
  expect(google.writes.filter(({ method }) => method === 'PATCH')).toEqual([])
})

test("deletes a block that became someone else's meeting as an event, with no question about its guests", async ({
  page,
  google,
}) => {
  await signIn(page)
  await block(page, ['standup'])
  await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(1)

  // Moved too, so that it does not stand behind its event.
  Object.assign(onlyOnTeam(google), {
    summary: 'Invited copy',
    start: { dateTime: today(14) },
    end: { dateTime: today(15) },
    organizer: { email: 'host@example.com' },
    attendees: [
      { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
      { email: EMAIL, self: true, responseStatus: 'needsAction' },
    ],
  })
  const changed = calendarEvents(page, 'Invited copy')
  await expect(changed).toHaveClass(/is-stopped/u)
  await changed.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Remove block' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: /^Delete/u }).click()
  await page.getByRole('dialog', { name: 'Delete “Invited copy”?' }).getByRole('button', { name: 'Delete' }).click()

  // The guests are the organizer's to email.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => calendarOf(google, 'team'), AFTER_UNDO).toEqual([])
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toMatchObject([{ sendUpdates: null }])
})

test('deletes the block of a meeting the user declines, and does not bring it back', async ({ page, google }) => {
  const invitation = original(google, 'standup')
  invitation.organizer = { email: 'host@example.com' }
  invitation.attendees = [
    { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
    { email: EMAIL, self: true, responseStatus: 'accepted' },
  ]
  await signIn(page)
  await block(page, ['standup'])
  await expect.poll(() => blocksOf(google, 'standup')).toHaveLength(1)

  invitation.attendees = [
    { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
    { email: EMAIL, self: true, responseStatus: 'declined' },
  ]
  await expect.poll(() => blocksOf(google, 'standup')).toEqual([])
  invitation.attendees = [
    { email: 'host@example.com', organizer: true, responseStatus: 'accepted' },
    { email: EMAIL, self: true, responseStatus: 'accepted' },
  ]
  await page.waitForTimeout(3000)
  expect(blocksOf(google, 'standup')).toEqual([])
})

test('asks before it deletes many blocks at once, and keeps them as plain events', async ({ page, google }) => {
  const ids = Array.from({ length: 12 }, (_, i) => `talk-${i}`)
  calendarOf(google, EMAIL).push(...ids.map((id, i) => timedEvent(id, `Talk ${i}`, 14 + (i % 6), 15 + (i % 6))))
  await signIn(page)
  await block(page, ids)
  await expect.poll(() => calendarOf(google, 'team')).toHaveLength(12)

  for (const id of ids) original(google, id).status = 'cancelled'
  const question = page.getByRole('dialog', { name: 'MyCal wants to delete 12 blocks' })
  await expect(question).toBeVisible({ timeout: 10_000 })
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toEqual([])

  await question.getByRole('button', { name: 'Keep them' }).click()
  await expect
    .poll(() => calendarOf(google, 'team').filter((event) => tagOf(event)?.['mycal-v'] !== undefined))
    .toEqual([])
  expect(calendarOf(google, 'team')).toHaveLength(12)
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
  await block(page, ['standup'])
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
  await block(page, ['standup'])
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
