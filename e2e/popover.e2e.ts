import {
  boxOf,
  calendarEvents,
  choose,
  clickMenuItem,
  EVENT,
  eventDetails,
  expect,
  GRID,
  pan,
  settingsAt,
  signIn,
  test,
  timedEvent,
  today,
} from './app'

test('names the meeting app on the join button, from a link in the location', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'sync',
    summary: 'Vendor sync',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    location: 'https://acme.zoom.us/j/987654321',
  })
  await signIn(page)
  await calendarEvents(page, 'Vendor sync').click()
  const join = page.getByRole('link', { name: 'Join Zoom' })
  await expect(join).toHaveAttribute('href', 'https://acme.zoom.us/j/987654321')
})

test('closes the details when the user scrolls the calendar', async ({ page }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await expect(eventDetails(page)).toBeVisible()
  await pan(page, 0, 120)
  await expect(eventDetails(page)).toBeHidden()
})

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

test('opens a place in Apple Maps, or in Google Maps once Settings says so', async ({ app, page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('visit', 'Studio visit', 15, 16),
    location: 'Keizersgracht 566, Amsterdam',
  })
  await signIn(page)
  await calendarEvents(page, 'Studio visit').click()
  await expect(eventDetails(page).getByRole('link', { name: 'Open in Apple Maps' })).toHaveAttribute(
    'href',
    'https://maps.apple.com/?q=Keizersgracht%20566%2C%20Amsterdam',
  )
  await page.keyboard.press('Escape')

  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  await choose(settings, 'Open places in', 'Google Maps')
  await page.keyboard.press('Escape')
  await calendarEvents(page, 'Studio visit').click()
  await expect(eventDetails(page).getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/search/?api=1&query=Keizersgracht%20566%2C%20Amsterdam',
  )
})

test('lists the rooms apart from the guests, each with whether it is booked', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('booked', 'Room review', 15, 16),
    attendees: [
      { email: 'e2e@example.com', self: true, organizer: true, responseStatus: 'accepted' },
      { email: 'lead@example.com', responseStatus: 'accepted' },
      {
        email: 'room4@resource.calendar.google.com',
        displayName: 'Room 4',
        resource: true,
        responseStatus: 'accepted',
      },
      { email: 'attic@resource.calendar.google.com', displayName: 'Attic', resource: true, responseStatus: 'declined' },
    ],
  })
  await signIn(page)
  await calendarEvents(page, 'Room review').click()
  const rooms = eventDetails(page).getByRole('list', { name: 'Rooms' }).getByRole('listitem')
  await expect(rooms).toHaveText(['Room 4Booked', 'AtticDeclined'])
  await expect(eventDetails(page)).toContainText('2 guests')
})

test('keeps long text inside the popover, and the popover inside the window', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'call',
    summary: 'Vendor call',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    location: `https://meet.example.com/join/${'a1b2c3d4'.repeat(20)}`,
    description: 'Agenda\n'.repeat(80),
    attendees: Array.from({ length: 30 }, (_, i) => ({ email: `guest${i}@example.com` })),
  })
  await signIn(page)
  await calendarEvents(page, 'Vendor call').click()
  const popover = page.getByRole('dialog', { name: 'Vendor call' })
  const location = popover.getByText(/^https:\/\/meet\.example\.com/u)
  await expect(location).toBeVisible()
  // A long link is cut, not let out: its box ends inside the popover.
  expect((await boxOf(location)).x + (await boxOf(location)).width).toBeLessThanOrEqual(
    (await boxOf(popover)).x + (await boxOf(popover)).width,
  )
  expect(await popover.evaluate((box) => box.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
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

test('lists the guests with their answers, and marks a meeting the only other guest declined', async ({
  page,
  google,
}) => {
  google.calendars[0]?.events.push({
    id: 'one-on-one',
    summary: 'Catch-up',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    attendees: [
      { email: 'e2e@example.com', self: true, organizer: true, responseStatus: 'accepted' },
      { email: 'ann@example.com', displayName: 'Ann Lee', responseStatus: 'declined' },
      { email: 'room-4@resource.calendar.google.com', resource: true, responseStatus: 'accepted' },
    ],
  })
  await signIn(page)
  const card = calendarEvents(page, 'Catch-up')
  await expect(card.getByRole('img', { name: 'The other guest declined' })).toBeVisible()

  await card.click()
  // The guests are a line with their number and how many gave each answer; the room is not a guest.
  await page.getByRole('button', { name: '2 guests: 1 yes, 1 no' }).click()
  // Open, each guest stands under their answer.
  const guests = page.getByRole('group', { name: 'Guests' })
  await expect(guests.getByRole('list', { name: 'Yes' }).getByRole('listitem')).toHaveText(
    /e2e@example\.comYouOrganizer$/u,
  )
  await expect(guests.getByRole('list', { name: 'No', exact: true }).getByRole('listitem')).toHaveText(
    /Ann Leeann@example\.com$/u,
  )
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

test('opens an event that the current-time line crosses, from a click on the line', async ({ page, google }) => {
  const now = Date.now()
  google.calendars[0]?.events.push({
    id: 'now',
    summary: 'Going on now',
    start: { dateTime: new Date(now - 20 * 60_000).toISOString() },
    end: { dateTime: new Date(now + 20 * 60_000).toISOString() },
  })
  await signIn(page)
  // The middle of the event is where the line is: the click goes to the event, not to the line. Near
  // midnight the event is in two days; the line crosses the part in today's column.
  const todayColumn = page.locator('[data-date][aria-current="date"]')
  await todayColumn.locator(EVENT, { hasText: 'Going on now' }).click({ timeout: 5000 })
  await expect(eventDetails(page).getByRole('heading', { name: 'Going on now' })).toBeVisible()
  await page.keyboard.press('Escape')

  // The dot at the left edge of the days still shows the exact time when pointed at.
  const line = await boxOf(page.locator('.nt-now-line'))
  const days = await boxOf(page.locator(GRID))
  await page.mouse.move(days.x + 4, line.y + line.height / 2)
  await expect(page.locator('.nt-now-time')).toHaveCSS('opacity', '1')
})
