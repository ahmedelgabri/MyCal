import { readFileSync } from 'node:fs'

import {
  AFTER_UNDO,
  clickMenuItem,
  MAC_HOME,
  settingsAt,
  day,
  deleteEvent,
  EMAIL,
  eventDetails,
  expect,
  openEditEvent,
  openNewEvent,
  pick,
  signIn,
  test,
  timedEvent,
  today,
  calendarEvents,
  onTauri,
} from './app'
import type { FakeGoogle } from './fake-google'
import type { MacData } from './fake-helper'
import { changeWebKitZone } from './webkit'

test('a time zone change moves the grid and an open edit, not the meeting', async ({ page, google }) => {
  await signIn(page)
  const start = today(9, 30)
  const dialog = await openEditEvent(page, 'Standup')
  await dialog.getByLabel('Title').fill('Project update')
  const timeZone = new Date(start).getTimezoneOffset() === 0 ? 'Europe/Amsterdam' : 'UTC'
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(
    new Date(start),
  )
  if (onTauri) await changeWebKitZone(page, timeZone)
  else {
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setTimezoneOverride', { timezoneId: timeZone })
  }
  await expect(page.locator('.nt-zone-name').first()).toHaveAttribute('title', new RegExp(timeZone, 'u'))
  await expect(calendarEvents(page, 'Standup')).toContainText(time)
  await expect(dialog.getByLabel('Start time')).toHaveValue(time)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.calendars[0]?.events.find((event) => event.summary === 'Project update')?.start.dateTime)
    .toBe(start)
})

test('moves an event to another calendar of the same account', async ({ page, google }) => {
  await signIn(page)
  const dialog = await openEditEvent(page, 'Standup')
  await pick(dialog, 'Calendar', 'Team')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
  expect(google.calendars.find((c) => c.id === EMAIL)?.events.map((e) => e.id)).not.toContain('standup')
  // The event keeps its place in the grid after the reload.
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
})

test('creates an event from the form', async ({ page, google }) => {
  await signIn(page)
  const dialog = await openNewEvent(page)
  await expect(dialog.getByRole('combobox', { name: 'Type' })).toHaveText('Event')
  await dialog.getByPlaceholder('Add title').fill('Dentist')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => google.calendars[0]?.events.map((e) => e.summary)).toContain('Dentist')
  await expect(calendarEvents(page, 'Dentist')).toBeVisible()
  expect(google.writes[0]?.body).not.toHaveProperty('conferenceData')
})

test('Google Meet follows the guest list until overridden and is only requested on save', async ({ page, google }) => {
  await signIn(page)
  const form = await openNewEvent(page)
  const meet = form.getByRole('switch', { name: 'Google Meet' })
  const guest = form.getByLabel('Add a guest')
  await expect(meet).not.toBeChecked()
  await guest.fill('ada@example.com')
  await expect(meet).toBeChecked()
  await guest.press('Enter')
  await guest.press('Backspace')
  await expect(meet).not.toBeChecked()
  await meet.click()
  await expect(meet).toBeChecked()
  await form.getByLabel('Title').fill('Solo call')
  expect(google.writes).toEqual([])
  await form.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.writes[0]?.body)
    .toMatchObject({
      summary: 'Solo call',
      conferenceData: { createRequest: { conferenceSolutionKey: { type: 'hangoutsMeet' } } },
    })
  await calendarEvents(page, 'Solo call').click()
  await expect(eventDetails(page).getByRole('link', { name: 'Join Google Meet' })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  )
})

test('switching to a calendar without Meet drops the conference request', async ({ page, google }) => {
  google.calendars.push({
    id: 'no-video',
    summary: 'No video',
    backgroundColor: '#0b8043',
    accessRole: 'owner',
    conferenceProperties: { allowedConferenceSolutionTypes: [] },
    events: [],
  })
  await signIn(page)
  const form = await openNewEvent(page)
  const meet = form.getByRole('switch', { name: 'Google Meet' })
  await meet.click()
  await pick(form, 'Calendar', 'No video')
  await expect(meet).toHaveCount(0)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => google.writes[0]?.path).toContain('/no-video/events')
  expect(google.writes[0]?.body).not.toHaveProperty('conferenceData')
})

test('the Google Meet setting can be turned off without hiding the event switch', async ({ app, page, google }) => {
  await signIn(page)
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  const automatic = settings.getByRole('switch', { name: /Automatically add Google Meet/u })
  await expect(automatic).toBeChecked()
  await automatic.click()
  await expect(automatic).not.toBeChecked()
  await page.keyboard.press('Escape')
  const form = await openNewEvent(page)
  await form.getByLabel('Add a guest').fill('ada@example.com')
  await form.getByLabel('Add a guest').press('Enter')
  const meet = form.getByRole('switch', { name: 'Google Meet' })
  await expect(meet).not.toBeChecked()
  await meet.click()
  await expect(meet).toBeChecked()
  await meet.click()
  await form.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Don’t send' }).click()
  await expect.poll(() => google.writes[0]?.sendUpdates).toBe('none')
  expect(google.writes[0]?.body).not.toHaveProperty('conferenceData')
})

test('uses the single date when All day hides an earlier end date', async ({ page, google }) => {
  await signIn(page)
  const form = await openNewEvent(page)
  await form.getByLabel('Title').fill('Holiday')
  await form.getByLabel('End date').fill(day(0))
  await form.getByLabel('Start date').fill(day(1))
  await form.getByRole('switch', { name: 'All day' }).click()
  await form.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Holiday'))
    .toMatchObject({
      start: { date: day(1) },
      end: { date: day(2) },
    })
})

test('moves a multi-day event with one all-day date and restores its times', async ({ page, google }) => {
  await signIn(page)
  const form = await openNewEvent(page)
  await form.getByLabel('Title').fill('Retreat')
  await form.getByLabel('Start date').fill(day(0))
  await form.getByLabel('End date').fill(day(2))
  await form.getByLabel('Start time').fill('10:15')
  const toggle = form.getByRole('switch', { name: 'All day' })
  await toggle.click()
  await expect(form.locator('input[type=date]')).toHaveCount(1)
  await expect(form.locator('input[type=time]')).toHaveCount(0)
  await form.getByLabel('Date', { exact: true }).fill(day(1))
  await toggle.click()
  await expect(form.getByLabel('Start time')).toHaveValue('10:15')
  await expect(form.getByLabel('End date')).toHaveValue(day(3))
  await toggle.click()
  await form.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Retreat'))
    .toMatchObject({
      start: { date: day(1) },
      end: { date: day(4) },
    })
})

test('renames an event, then deletes it after confirming', async ({ page, google }) => {
  await signIn(page)
  const dialog = await openEditEvent(page, 'Standup')
  await dialog.getByPlaceholder('Add title').fill('Daily standup')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(calendarEvents(page, 'Daily standup')).toBeVisible()

  const ids = (): string[] => eventIds(google)
  // Gone from the screen at once, and back with "Undo": the account never heard of it.
  await deleteEvent(page, 'Daily standup')
  await expect(page.locator('#toast')).toContainText('Deleted “Daily standup”')
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
  await expect(calendarEvents(page, 'Daily standup')).toBeVisible()
  expect(ids()).toContain('standup')

  await deleteEvent(page, 'Daily standup')
  await expect.poll(ids, AFTER_UNDO).not.toContain('standup')
  expect(google.writes.filter((write) => write.method === 'DELETE')).toHaveLength(1)
})

test('deletes an invitation from someone else from the calendar, and emails no one', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...timedEvent('theirs', 'Their meeting', 15, 16),
    organizer: { email: 'ann@example.com' },
    attendees: [
      { email: 'ann@example.com', organizer: true, responseStatus: 'accepted' },
      { email: EMAIL, self: true, responseStatus: 'needsAction' },
    ],
  })
  await signIn(page)
  // Asked only whether to delete: the guests are the organizer's to email.
  await deleteEvent(page, 'Their meeting')

  await expect.poll(() => eventIds(google), AFTER_UNDO).not.toContain('theirs')
  expect(google.writes.filter((write) => write.method === 'DELETE')).toMatchObject([{ sendUpdates: null }])
})

test('sends a delete that still waits for "Undo" before MyCal quits', async ({ app, page, google }) => {
  await signIn(page)
  await deleteEvent(page, 'Standup')
  google.writeDelayMs = 300
  await app.close()
  expect(eventIds(google)).not.toContain('standup')
})

interface Attendee {
  email?: string
  responseStatus?: string
}

/** A guest says yes in their own calendar. */
function accept(attendees: Attendee[] | undefined, email: string): void {
  const guest = attendees?.find((attendee) => attendee.email === email)
  if (!guest) throw new Error(`The fake server has no guest ${email}`)
  guest.responseStatus = 'accepted'
}

test.describe('guest suggestions', () => {
  test.use({
    macCalendar: {
      ...MAC_HOME,
      contacts: [
        { name: 'Ada Lovelace', email: 'ada@example.com' },
        { name: 'Grace Hopper', email: 'grace@example.com' },
      ],
    },
  })
  test('suggests contacts for each new guest and tabs out of an empty field', async ({ page }) => {
    await signIn(page)
    const form = await openNewEvent(page)
    const guest = form.getByRole('combobox', { name: 'Add a guest' })
    await guest.fill('Lovelace')
    const ada = form.getByRole('option', { name: /Ada Lovelace/u })
    await expect(ada).toBeVisible()
    await expect(guest).toHaveAttribute('aria-activedescendant', String(await ada.getAttribute('id')))
    await expect(form.getByRole('option', { name: /as typed/u })).toHaveCount(0)
    await guest.press('Enter')
    await expect(guest).toHaveAttribute('aria-expanded', 'false')
    await expect(guest).not.toHaveAttribute('aria-activedescendant')
    await expect(form.getByRole('button', { name: 'Remove ada@example.com' })).toBeVisible()
    await guest.fill('Hopper')
    await expect(form.getByRole('option', { name: /Grace Hopper/u })).toBeVisible()
    await guest.press('Tab')
    await expect(form.getByRole('button', { name: 'Remove grace@example.com' })).toBeVisible()
    await expect(guest).toBeFocused()
    await guest.press('Tab')
    await expect(form.getByRole('radio', { name: 'Busy' })).toBeFocused()
  })
})

test.describe('contacts on a Mac that has not been asked for them', () => {
  test.skip(!onTauri, 'Electron asks in its welcome, which a copied profile skips.')
  test.use({
    macCalendar: {
      ...MAC_HOME,
      contacts: [{ name: 'Ada Lovelace', email: 'ada@example.com' }],
      contactsUnasked: true,
    },
  })
  test('the first guest search asks for them once', async ({ page, macFile }) => {
    const asked = (): number =>
      (JSON.parse(readFileSync(macFile, 'utf8')) as MacData).writes.filter((w) => w.command === 'contacts-request')
        .length
    await signIn(page)
    const guest = (await openNewEvent(page)).getByRole('combobox', { name: 'Add a guest' })
    expect(asked()).toBe(0)
    await guest.fill('Love')
    await expect.poll(asked).toBe(1)
    await guest.fill('Lovelace')
    await expect(page.getByRole('option', { name: /Ada Lovelace/u })).toBeVisible()
    expect(asked()).toBe(1)
  })
})

test('adds guests by separator or list and only removes the last guest on empty Backspace', async ({ page }) => {
  await signIn(page)
  const form = await openNewEvent(page)
  const guest = form.getByLabel('Add a guest')
  await guest.pressSequentially('a@example.com b@example.com,c@example.com')
  await guest.press('Tab')
  await expect(guest).toHaveValue('')
  await expect(guest).toBeFocused()
  await page.keyboard.insertText('d@example.com,e@example.com f@example.com')
  const guests = form.getByRole('list', { name: 'Guests' }).getByRole('listitem')
  await expect(guests).toHaveCount(6)
  await guest.fill('x')
  await guest.press('Backspace')
  await expect(guests).toHaveCount(6)
  await guest.press('Backspace')
  await expect(guests).toHaveCount(5)
  await expect(guests.last().getByRole('button', { name: 'Remove e@example.com' })).toBeVisible()
  await expect(guest).toBeFocused()
})

test('invites guests to a new event, and removes one later without losing the other answers', async ({
  page,
  google,
}) => {
  await signIn(page)
  const form = await openNewEvent(page)
  await form.getByPlaceholder('Add title').fill('Planning')
  await form.getByLabel('Add a guest').fill('ada@example.com')
  await form.getByLabel('Add a guest').press('Enter')
  // An address still in the field when saving counts too.
  await form.getByLabel('Add a guest').fill('grace@example.com')
  await expect(form.getByRole('switch', { name: 'Google Meet' })).toBeChecked()
  await form.getByRole('button', { name: 'Save' }).click()
  await page
    .getByRole('dialog', { name: 'Email an invitation to the guests?' })
    .getByRole('button', { name: 'Send', exact: true })
    .click()
  const attendees = (): Attendee[] | undefined =>
    google.calendars[0]?.events.find((e) => e.summary === 'Planning')?.['attendees'] as Attendee[] | undefined
  await expect.poll(() => attendees()?.map((a) => a.email)).toEqual(['ada@example.com', 'grace@example.com'])

  expect(google.writes[0]).toMatchObject({
    conferenceDataVersion: '1',
    sendUpdates: 'all',
    body: { conferenceData: { createRequest: { requestId: expect.any(String) } } },
  })
  accept(attendees(), 'grace@example.com')
  await page.reload()
  const edit = await openEditEvent(page, 'Planning')
  await expect(edit.getByRole('switch', { name: 'Google Meet' })).toHaveCount(0)
  await edit.getByRole('button', { name: 'Remove ada@example.com' }).click()
  await edit.getByRole('button', { name: 'Save' }).click()
  await page
    .getByRole('dialog', { name: 'Email the guests about this change?' })
    .getByRole('button', { name: 'Don’t send' })
    .click()
  await expect.poll(() => attendees()).toEqual([{ email: 'grace@example.com', responseStatus: 'accepted' }])

  // Deleting it asks once more, and each answer reached Google with its request.
  await calendarEvents(page, 'Planning').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await page
    .getByRole('dialog', { name: 'Email the guests that the event is cancelled?' })
    .getByRole('button', { name: 'Send', exact: true })
    .click()
  await expect.poll(() => attendees(), AFTER_UNDO).toBeUndefined()
  expect(google.writes.map((write) => `${write.method} ${write.sendUpdates}`)).toEqual([
    'POST all',
    'PATCH none',
    'DELETE all',
  ])
})

const eventIds = (google: FakeGoogle): string[] => google.calendars[0]?.events.map((e) => e.id) ?? []

test("books a room the account has, saying whether each one is free at the event's time", async ({ page, google }) => {
  google.calendars.push(
    {
      id: 'room4@resource.calendar.google.com',
      summary: 'Room 4',
      backgroundColor: '#8e8e93',
      accessRole: 'reader',
      events: [],
    },
    {
      id: 'attic@resource.calendar.google.com',
      summary: 'Attic',
      backgroundColor: '#8e8e93',
      accessRole: 'reader',
      events: [timedEvent('taken', 'Busy', 15, 16)],
    },
  )
  await signIn(page)
  const dialog = await openNewEvent(page)
  await dialog.getByPlaceholder('Add title').fill('Planning')
  // Today, when the Attic is taken; the form opens on the last day in view.
  await dialog.getByLabel('Start date').fill(day(0))
  await dialog.getByLabel('End date').fill(day(0))
  await dialog.getByLabel('Start time').fill('15:00')
  await dialog.getByLabel('End time').fill('16:00')
  const location = dialog.getByLabel('Location', { exact: true })
  await location.fill('attic')
  await expect(dialog.getByRole('option', { name: /Book Attic/u })).toContainText('Busy')
  await location.press('Enter')
  await expect(dialog.getByRole('list', { name: 'Rooms' })).toHaveCount(0)
  await location.fill('room')
  await expect(dialog.getByRole('option', { name: /Book Room 4/u })).toContainText('Free')
  await location.press('ArrowDown')
  await location.press('Enter')
  await expect(location).toHaveValue('attic')
  await expect(dialog.getByRole('list', { name: 'Rooms' })).toHaveText('Room 4')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Planning')?.['attendees'])
    .toEqual([{ email: 'room4@resource.calendar.google.com', displayName: 'Room 4', resource: true }])

  // Taken off in the form, the room is no longer booked.
  const edit = await openEditEvent(page, 'Planning')
  await edit.getByRole('list', { name: 'Rooms' }).getByRole('button', { name: 'Remove Room 4' }).click()
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Planning')?.['attendees']).toEqual([])
})
