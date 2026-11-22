import type { Locator, Page } from '@playwright/test'

import {
  AFTER_UNDO,
  boxOf,
  choose,
  chooseFromMenu,
  dragDown,
  EMAIL,
  expect,
  hourHeight,
  lastLane,
  pick,
  signIn,
  test,
  today,
  calendarEvents,
  eventDetails,
  WORKING_LOCATION,
} from './app'
import type { FakeGoogle } from './fake-google'

test('moves an event to another calendar of the same account', async ({ page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Edit' }).click()

  const dialog = page.getByRole('dialog')
  await pick(dialog, 'Calendar', 'Team')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
  expect(google.calendars.find((c) => c.id === EMAIL)?.events.map((e) => e.id)).not.toContain('standup')
  // The event keeps its place in the grid after the reload.
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
})

test('offers no other calendars for an event whose account has only one', async ({ page, google }) => {
  google.calendars.splice(1)
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByRole('dialog').getByLabel('Calendar')).toHaveCount(0)
})

test('creates an event from the form', async ({ page, google }) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Add title').fill('Dentist')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => google.calendars[0]?.events.map((e) => e.summary)).toContain('Dentist')
  await expect(calendarEvents(page, 'Dentist')).toBeVisible()
})

test('renames an event, then deletes it after confirming', async ({ page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Add title').fill('Daily standup')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(calendarEvents(page, 'Daily standup')).toBeVisible()

  const ids = (): string[] => eventIds(google)
  const remove = async (): Promise<void> => {
    await calendarEvents(page, 'Daily standup').click()
    await page.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(calendarEvents(page, 'Daily standup')).toHaveCount(0)
  }
  // Gone from the screen at once, and back with "Undo": the account never heard of it.
  await remove()
  await expect(page.locator('#toast')).toContainText('Deleted “Daily standup”')
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
  await expect(calendarEvents(page, 'Daily standup')).toBeVisible()
  expect(ids()).toContain('standup')

  await remove()
  await expect.poll(ids, AFTER_UNDO).not.toContain('standup')
  expect(google.writes.filter((write) => write.method === 'DELETE')).toHaveLength(1)
})

test('deletes an invitation from someone else from the calendar, and emails no one', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'theirs',
    summary: 'Their meeting',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    organizer: { email: 'ann@example.com' },
    attendees: [
      { email: 'ann@example.com', organizer: true, responseStatus: 'accepted' },
      { email: EMAIL, self: true, responseStatus: 'needsAction' },
    ],
  })
  await signIn(page)
  await calendarEvents(page, 'Their meeting').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  // Asked only whether to delete: the guests are the organizer's to email.
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(calendarEvents(page, 'Their meeting')).toHaveCount(0)

  await expect.poll(() => eventIds(google), AFTER_UNDO).not.toContain('theirs')
  expect(google.writes.filter((write) => write.method === 'DELETE')).toMatchObject([{ sendUpdates: null }])
})

test('sends a delete that still waits for "Undo" when the window goes', async ({ page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)
  await page.reload()
  await expect.poll(() => eventIds(google), { timeout: 2000 }).not.toContain('standup')
})

test('sends a delete that still waits for "Undo" before MyCal quits', async ({ app, page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)
  google.writeDelayMs = 300
  const gone = new Promise((resolve) => {
    app.process().once('exit', resolve)
  })
  await app.evaluate(({ app: electron }) => {
    electron.quit()
  })
  await gone
  expect(eventIds(google)).not.toContain('standup')
})

test('blocks an event on two calendars at once, then removes one block and changes the other', async ({
  page,
  google,
}) => {
  google.calendars.push({
    id: 'clients',
    summary: 'Clients',
    backgroundColor: '#f09300',
    accessRole: 'owner',
    events: [],
  })
  await signIn(page)
  await calendarEvents(page, 'Lunch').click()
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Block on…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Block “Lunch”' })
  await expect(dialog.getByRole('button', { name: 'Block time' })).toBeDisabled()
  await calendarLine(dialog, 'Team').click()
  await calendarLine(dialog, 'Clients').click()
  await expect(
    dialog.getByRole('radiogroup', { name: 'What the block on Team shows' }).getByRole('radio', { name: 'Busy' }),
  ).toBeChecked()
  await choose(dialog, 'What the block on Clients shows', 'Details')
  await dialog.getByRole('button', { name: 'Block on 2 calendars' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => summaries(google, 'team')).toEqual(['Busy'])
  await expect.poll(() => summaries(google, 'clients')).toEqual(['Lunch'])

  // The original is the top card of the stack, and the one its menu is for.
  const original = calendarEvents(page, 'Lunch').filter({ has: page.getByRole('img', { name: 'On 3 calendars' }) })
  await original.click({ button: 'right' })
  await chooseFromMenu(page, ['Block on…'])
  await expect(dialog.getByRole('checkbox', { name: 'Team blocked already' })).toBeChecked()
  await expect(
    dialog.getByRole('radiogroup', { name: 'What the block on Clients shows' }).getByRole('radio', { name: 'Details' }),
  ).toBeChecked()
  await calendarLine(dialog, 'Team').click()
  await expect(dialog.getByText('Removes the block')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Remove 1 block' })).toBeEnabled()
  await choose(dialog, 'What the block on Clients shows', 'Busy')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => summaries(google, 'team')).toEqual([])
  await expect.poll(() => summaries(google, 'clients')).toEqual(['Busy'])
  await expect(page.getByRole('img', { name: 'On 2 calendars' })).toBeVisible()
})

test('keeps a block with its event when the event goes to another calendar and is changed again at once', async ({
  page,
  google,
}) => {
  google.calendars.push({
    id: 'clients',
    summary: 'Clients',
    backgroundColor: '#f09300',
    accessRole: 'owner',
    events: [],
  })
  await signIn(page)
  await calendarEvents(page, 'Lunch').click()
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Block on…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Block “Lunch”' })
  await calendarLine(dialog, 'Team').click()
  await dialog.getByRole('button', { name: 'Block on 1 calendar' }).click()
  await expect.poll(() => summaries(google, 'team')).toEqual(['Busy'])

  // Slow enough that the new time is on screen before the move to Clients is done.
  google.writeDelayMs = 700
  await moveTo(page, 'Lunch', '15:00', '16:00', 'Clients')
  await moveTo(page, 'Lunch', '16:00', '17:00')
  await expect.poll(() => teamBlockStart(google), { timeout: 10_000 }).toBe(Date.parse(today(16)))
})

test('creates an out of office event with its decline options', async ({ page, google }) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  // The type is asked for less often, so it waits behind "More options".
  await dialog.getByRole('button', { name: 'More options' }).click()
  await dialog.getByRole('radio', { name: 'Out of office' }).click()
  await expect(dialog.getByLabel('All day')).toHaveCount(0)
  await dialog.getByPlaceholder('Add title').fill('Dentist')
  // A message goes with declined invitations, so there is none to write while nothing is declined.
  await pick(dialog, 'Decline', 'Nothing')
  await expect(dialog.getByLabel('Message')).toHaveCount(0)
  await pick(dialog, 'Decline', 'New and existing meetings')
  await dialog.getByLabel('Message').fill('Back at 3')
  await dialog.getByRole('button', { name: 'Save' }).click()

  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Dentist'))
    .toMatchObject({
      eventType: 'outOfOffice',
      outOfOfficeProperties: { autoDeclineMode: 'declineAllConflictingInvitations', declineMessage: 'Back at 3' },
    })
  await calendarEvents(page, 'Dentist').click()
  await expect(eventDetails(page).getByText('Out of office', { exact: true })).toBeVisible()
})

test('creates a working location, and offers types only on the main calendar', async ({ page, google }) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'More options' }).click()
  await pick(dialog, 'Calendar', 'Team')
  await expect(dialog.getByRole('radiogroup', { name: 'Type' })).toHaveCount(0)
  await pick(dialog, 'Calendar', EMAIL)

  await dialog.getByRole('radio', { name: 'Working location' }).click()
  await pick(dialog, 'Place', 'Office')
  await dialog.getByPlaceholder('Name').fill('HQ')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'HQ'))
    .toMatchObject({
      eventType: 'workingLocation',
      workingLocationProperties: { type: 'officeLocation', officeLocation: { label: 'HQ' } },
    })
  await expect(page.locator(WORKING_LOCATION, { hasText: 'HQ' })).toBeVisible()
})

test('creates a repeating event, with a plain choice and with a custom one', async ({ page, google }) => {
  await signIn(page)
  const lane = await lastLane(page)
  const recurrenceOf = (summary: string): unknown =>
    google.calendars[0]?.events.find((e) => e.summary === summary)?.recurrence

  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Add title').fill('Review')
  await pick(dialog, 'Repeat', 'Every week')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => recurrenceOf('Review')).toEqual(['RRULE:FREQ=WEEKLY'])

  await lane.dblclick({ position: { x: 20, y: 420 } })
  await dialog.getByPlaceholder('Add title').fill('Gym')
  await pick(dialog, 'Repeat', 'Custom…')
  await dialog.getByLabel('Repeat every').fill('2')
  await dialog.getByRole('button', { name: 'Monday' }).click()
  await dialog.getByRole('button', { name: 'Thursday' }).click()
  await pick(dialog, 'Repeat ends', 'After a number of times')
  await dialog.getByLabel('Number of times').fill('6')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => recurrenceOf('Gym')).toEqual(['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=6'])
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

test('invites guests to a new event, and removes one later without losing the other answers', async ({
  page,
  google,
}) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Add title').fill('Planning')
  await dialog.getByLabel('Add a guest').fill('ada@example.com')
  await dialog.getByLabel('Add a guest').press('Enter')
  // An address still in the field when saving counts too.
  await dialog.getByLabel('Add a guest').fill('grace@example.com')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await page
    .getByRole('dialog', { name: 'Email an invitation to the guests?' })
    .getByRole('button', { name: 'Send', exact: true })
    .click()
  const attendees = (): Attendee[] | undefined =>
    google.calendars[0]?.events.find((e) => e.summary === 'Planning')?.['attendees'] as Attendee[] | undefined
  await expect.poll(() => attendees()?.map((a) => a.email)).toEqual(['ada@example.com', 'grace@example.com'])

  accept(attendees(), 'grace@example.com')
  await page.reload()
  await calendarEvents(page, 'Planning').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await dialog.getByRole('button', { name: 'Remove ada@example.com' }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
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

/** Start and end of the standup at the account, in milliseconds. */
function standupTimes(google: FakeGoogle): number[] {
  const standup = google.calendars[0]?.events.find((e) => e.id === 'standup')
  return [standup?.start.dateTime, standup?.end.dateTime].map((time) => Date.parse(time ?? ''))
}

test('moves an event by dragging it, and makes it longer by dragging its lower edge', async ({ page, google }) => {
  await signIn(page)
  const standup = calendarEvents(page, 'Standup')
  const hour = await hourHeight(page)

  const before = await boxOf(standup)
  await dragDown(page, { x: before.x + before.width / 2, y: before.y + before.height / 2 }, hour)
  await expect.poll(() => standupTimes(google)).toEqual([Date.parse(today(10, 30)), Date.parse(today(11))])

  // Until the account has the move, the event cannot be changed again.
  await expect(standup).not.toHaveClass(/is-saving/u)
  // The edge to drag by appears when the pointer is over the event.
  await page.mouse.move(0, 0)
  await standup.hover()
  const after = await boxOf(standup)
  await dragDown(page, { x: after.x + after.width / 2, y: after.y + after.height - 2 }, hour)
  await expect.poll(() => standupTimes(google)).toEqual([Date.parse(today(10, 30)), Date.parse(today(12))])
})

test('keeps a changed event form open on a click outside it, and asks before Escape discards it', async ({ page }) => {
  await signIn(page)
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  const form = page.getByRole('dialog', { name: 'New event' })
  await form.getByPlaceholder('Add title').fill('Dentist')

  // By position: a press outside a dialog goes to the layer behind it.
  await page.mouse.click(20, 700)
  await expect(form.getByPlaceholder('Add title')).toHaveValue('Dentist')

  // Escape asks first, because the form was changed.
  const question = page.getByRole('dialog', { name: 'Discard your changes?' })
  await page.keyboard.press('Escape')
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(form.getByPlaceholder('Add title')).toHaveValue('Dentist')
  await page.keyboard.press('Escape')
  await question.getByRole('button', { name: 'Discard' }).click()
  await expect(form).toBeHidden()

  // An untouched form closes at once.
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  await expect(form).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('says what is wrong under the field it is about, and keeps the form open', async ({ page }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit event' })
  await dialog.getByLabel('End time').fill('08:00')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('The event must end after it starts.')
  await expect(dialog.getByPlaceholder('Add title')).toHaveValue('Standup')
})

test.describe('a block of an event on this Mac', () => {
  test.use({
    macCalendar: {
      status: 'granted',
      calendars: [
        { id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true },
        { id: 'family', title: 'Family', source: 'iCloud', color: '#34c759', writable: true },
      ],
      events: [
        {
          id: `dentist@${Date.parse(today(15)) / 1000}`,
          calendarId: 'home',
          title: 'Dentist',
          start: today(15),
          end: today(16),
          allDay: false,
          busy: true,
          recurring: false,
          editable: true,
        },
      ],
      writes: [],
    },
  })

  test('follows the event each time it moves, though its ID changes with its start and calendar', async ({
    page,
    google,
  }) => {
    await signIn(page)
    const dentist = calendarEvents(page, 'Dentist')
    await dentist.click()
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Block on…' }).click()
    const dialog = page.getByRole('dialog')
    await calendarLine(dialog, 'Team').click()
    await dialog.getByRole('button', { name: 'Block on 1 calendar' }).click()
    await expect.poll(() => teamBlockStart(google)).toBe(Date.parse(today(15)))

    await moveTo(page, 'Dentist', '16:00', '17:00')
    await expect.poll(() => teamBlockStart(google)).toBe(Date.parse(today(16)))
    // The event has a new ID now; the block still follows.
    await moveTo(page, 'Dentist', '17:00', '18:00', 'Family')
    await expect.poll(() => teamBlockStart(google)).toBe(Date.parse(today(17)))
    // Now on another calendar too.
    await moveTo(page, 'Dentist', '18:00', '19:00')
    await expect.poll(() => teamBlockStart(google)).toBe(Date.parse(today(18)))
  })
})

test.describe('a block on a Mac calendar that fails', () => {
  test.use({
    macCalendar: {
      status: 'granted',
      fails: ['create'],
      calendars: [{ id: 'family', title: 'Family', source: 'iCloud', color: '#34c759', writable: true }],
      events: [],
      writes: [],
    },
  })

  test('does not stop the block on the other calendar, and names the one that failed', async ({ page, google }) => {
    await signIn(page)
    await calendarEvents(page, 'Lunch').click()
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Block on…' }).click()
    const dialog = page.getByRole('dialog')
    await calendarLine(dialog, 'Team').click()
    await calendarLine(dialog, 'Family').click()
    await dialog.getByRole('button', { name: 'Block on 2 calendars' }).click()
    await expect(page.locator('#toast')).toContainText('Could not block on Family: ')
    await expect.poll(() => summaries(google, 'team')).toEqual(['Busy'])
  })
})

/** A calendar's line in the block dialog: a click on it ticks or unticks the calendar. */
const calendarLine = (dialog: Locator, name: string): Locator => dialog.locator('label', { hasText: name })

const summaries = (google: FakeGoogle, calendarId: string): string[] | undefined =>
  google.calendars.find((c) => c.id === calendarId)?.events.map((e) => e.summary)

/** When the block on the calendar "Team" starts, in milliseconds; NaN while there is none. */
function teamBlockStart(google: FakeGoogle): number {
  const busy = google.calendars.find((c) => c.id === 'team')?.events.find((e) => e.summary === 'Busy')
  return Date.parse(busy?.start.dateTime ?? '')
}

/** Gives an event a new start and end time today, and maybe a new calendar, through its form. */
async function moveTo(page: Page, title: string, start: string, end: string, calendar?: string): Promise<void> {
  await calendarEvents(page, title).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const form = page.getByRole('dialog', { name: 'Edit event' })
  await form.getByLabel('Start time').fill(start)
  await form.getByLabel('End time').fill(end)
  if (calendar !== undefined) await pick(form, 'Calendar', calendar)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(calendarEvents(page, title)).toContainText(`${start} – ${end}`)
}
