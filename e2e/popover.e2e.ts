import { calendarEvents, copied, EVENT, eventDetails, expect, signIn, test, timedEvent, today } from './app'

test('makes the links in the location and the description clickable', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('review', 'Design review', 15, 16),
    location: 'Room 4, or https://meet.example.com/abc',
    description:
      'Notes: <a href="https://docs.example.com/plan">the plan</a>.<br>Also see https://wiki.example.com/page.',
  })
  await signIn(page)
  await calendarEvents(page, 'Design review').click()
  const popover = eventDetails(page)
  await expect(popover.getByRole('link', { name: 'https://meet.example.com/abc' })).toHaveAttribute(
    'href',
    'https://meet.example.com/abc',
  )
  await expect(popover.getByRole('link', { name: 'the plan' })).toHaveAttribute('href', 'https://docs.example.com/plan')
  // The full stop after a link ends the sentence; it is no part of the address.
  await expect(popover.getByRole('link', { name: 'https://wiki.example.com/page' })).toHaveAttribute(
    'href',
    'https://wiki.example.com/page',
  )
  await expect(popover).toContainText('Notes: the plan.')
})

test("copies the meeting's ID and passcode, for typing into a room", async ({ app, page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('review', 'Design review', 15, 16),
    location: 'https://studio.zoom.us/j/81234567890?pwd=bXlzZWNyZXQ',
    description: 'Join Zoom Meeting<br>Meeting ID: 812 3456 7890<br>Passcode: 4f9Kq2',
  })
  await signIn(page)
  await calendarEvents(page, 'Design review').click()
  const popover = eventDetails(page)
  // A room's keypad takes the ID's digits without the spaces.
  await popover.getByRole('button', { name: 'Copy ID 812 3456 7890' }).click()
  await expect.poll(async () => copied(app)).toBe('81234567890')
  await popover.getByRole('button', { name: 'Copy Passcode 4f9Kq2' }).click()
  await expect.poll(async () => copied(app)).toBe('4f9Kq2')
})

test('answers an invitation, and declines with a note', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'review',
    summary: 'Design review',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    attendees: [
      { email: 'lead@example.com', responseStatus: 'accepted' },
      { email: 'e2e@example.com', self: true, responseStatus: 'needsAction' },
    ],
  })
  const guests = (): unknown => google.calendars[0]?.events.find((e) => e.id === 'review')?.['attendees']
  await signIn(page)
  const review = calendarEvents(page, 'Design review')

  await review.click()
  await page.getByRole('radiogroup', { name: 'Going?' }).getByRole('radio', { name: 'Yes' }).click()
  // Only the user's own entry changes; the other guests are sent back as they were.
  await expect.poll(guests).toEqual([
    { email: 'lead@example.com', responseStatus: 'accepted' },
    { email: 'e2e@example.com', self: true, responseStatus: 'accepted' },
  ])

  // The grid draws the answer first: an invitation not yet answered is an outline.
  await expect(page.locator(`${EVENT}.is-accepted`, { hasText: 'Design review' })).toBeVisible()
  await review.click()
  await expect(page.getByRole('radio', { name: 'Yes' })).toBeChecked()
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'No, with a note…' }).click()
  await page.getByRole('dialog').getByLabel('Note to the organizer').fill('On leave that day.\nBack on Monday.')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect.poll(guests).toContainEqual({
    email: 'e2e@example.com',
    self: true,
    responseStatus: 'declined',
    comment: 'On leave that day.\nBack on Monday.',
  })
  // Declined events are hidden unless Settings shows them.
  await expect(review).toHaveCount(0)
})

test('asks whether a reply to a repeating event is for this one or all of them', async ({ page, google }) => {
  const self = { email: 'e2e@example.com', self: true, responseStatus: 'needsAction' }
  const time = { start: { dateTime: today(15) }, end: { dateTime: today(16) } }
  google.calendars[0]?.events.push(
    {
      id: 'weekly',
      summary: 'Weekly series',
      start: { dateTime: '2020-01-06T15:00:00Z' },
      end: { dateTime: '2020-01-06T16:00:00Z' },
      attendees: [self],
    },
    { id: 'weekly_today', summary: 'Weekly', recurringEventId: 'weekly', ...time, attendees: [self] },
  )
  const answer = (id: string): unknown =>
    (
      google.calendars[0]?.events.find((e) => e.id === id)?.['attendees'] as { responseStatus: string }[] | undefined
    )?.[0]?.responseStatus
  await signIn(page)

  await calendarEvents(page, 'Weekly').click()
  await page.getByRole('radiogroup', { name: 'Going?' }).getByRole('radio', { name: 'Maybe' }).click()
  await page
    .getByRole('dialog', { name: 'Reply to recurring event' })
    .getByRole('button', { name: 'All events' })
    .click()
  await expect.poll(() => answer('weekly')).toBe('tentative')
  expect(answer('weekly_today')).toBe('needsAction')
})

test('leaves an event that guests may change to Google Calendar, and says so', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('theirs', 'Their meeting', 15, 16),
    organizer: { email: 'ann@example.com' },
    guestsCanModify: true,
    htmlLink: 'https://calendar.google.com/calendar/event?eid=theirs',
  })
  await signIn(page)
  const theirs = calendarEvents(page, 'Their meeting')
  await theirs.hover()
  await page.mouse.down()
  await page.mouse.move(400, 500, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('#toast')).toContainText('open it in Google Calendar')
  expect(google.writes).toEqual([])

  await theirs.click()
  await expect(page.getByText('Guests can change this event, but only in Google Calendar.')).toBeVisible()
  await page.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: 'Open in Google Calendar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)
})
