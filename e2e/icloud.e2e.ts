import assert from 'node:assert/strict'

import type { ElectronApplication, Page } from '@playwright/test'

import type { CalendarApi } from '../src/shared/api'
import type { EventFields } from '../src/shared/types'
import {
  installE2eCalendar,
  accountFlow,
  AFTER_UNDO,
  calendarEvents,
  chooseFromMenu,
  clickMenuItem,
  clickNotification,
  closeAllWindows,
  desktop,
  DAY_NUMBER,
  deleteEvent,
  EMAIL,
  eventDetails,
  expect,
  MAC_HOME,
  macEvent,
  openEditEvent,
  openNewEvent,
  pick,
  settingsAt,
  signIn,
  test as base,
  timedEvent,
  today,
  writeMacData,
} from './app'
import { EMAIL_ICLOUD, PASSWORD_ICLOUD, icsEvent, startFakeICloud } from './fake-icloud'

const test = base.extend<{ dav: Awaited<ReturnType<typeof startFakeICloud>> }>({
  dav: async ({}, use) => {
    const server = await startFakeICloud()
    try {
      await use(server)
    } finally {
      await server.close()
    }
  },
  icloudUrl: async ({ dav }, use) => {
    await use(dav.url)
  },
})

test.use({ macCalendar: { ...MAC_HOME, events: [macEvent('dentist', 'Dentist', 8, 9)] } })

const directSignIn = async (page: Page): ReturnType<CalendarApi['connectICloud']> =>
  page.evaluate(async ({ email, password }) => window.e2eCalendar.connectICloud(email, password), {
    email: EMAIL_ICLOUD,
    password: PASSWORD_ICLOUD,
  })

test('connects direct iCloud alongside Google and EventKit, keeps a complete cache and reconnects the same principal', async ({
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
    ['Dentist', 'Standup', 'Direct appointment'].map(async (title) =>
      expect(calendarEvents(page, title)).toBeVisible(),
    ),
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
  await page.getByRole('button', { name: `Reconnect ${EMAIL_ICLOUD}` }).click()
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
  const report = (await desktop(app)).clipboard
  expect(report).toContain('Google calendars: 3')
  expect(report).toContain('iCloud accounts: 1')
  expect(report).toContain('iCloud calendars: 2')
  expect(report).not.toContain(EMAIL_ICLOUD)
  expect(report).not.toContain(PASSWORD_ICLOUD)
  expect(report).not.toContain('/123/calendars/')
})

/** MyCal's next start with the same profile: runs `use` in its window, then quits it. */
async function afterRestart(
  launchApp: () => Promise<ElectronApplication>,
  pageErrors: string[],
  use: (page: Page) => Promise<void>,
): Promise<void> {
  const restarted = await launchApp()
  try {
    await restarted.context().addInitScript(installE2eCalendar)
    const page = await restarted.firstWindow()
    // A window that loaded before the script was in place gets the handle here.
    await page.waitForLoadState()
    await page.evaluate(installE2eCalendar)
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await use(page)
  } finally {
    await restarted.close()
  }
}

test('keeps a cached event read-only when its resource cannot be parsed, and says so also after a restart', async ({
  app,
  launchApp,
  page,
  pageErrors,
  dav,
}) => {
  dav.set('bad.ics', icsEvent('saved', 'Cached copy', today(11), today(12)))
  await directSignIn(page)
  await expect(calendarEvents(page, 'Cached copy')).toBeVisible()
  dav.set('bad.ics', icsEvent('saved', 'Unreadable', today(11), today(12)).replace('UID:saved\r\n', ''))
  dav.set('good.ics', icsEvent('new', 'New healthy event', today(13), today(14)))
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const warning = 'MyCal could not read 1 event on this iCloud calendar'
  await expect(page.getByRole('status').filter({ hasText: warning })).toBeVisible()
  await expect(calendarEvents(page, 'New healthy event')).toBeVisible()
  await calendarEvents(page, 'Cached copy').click()
  await expect(eventDetails(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)

  // With no connection the next start has only what it kept: the warning is part of that.
  dav.state.mode = 'offline'
  await app.close()
  await afterRestart(launchApp, pageErrors, async (reopened) => {
    await expect(calendarEvents(reopened, 'Cached copy')).toBeVisible()
    await expect(reopened.getByRole('status').filter({ hasText: warning })).toBeVisible()
  })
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

test('reconciles a lost create, sends an edit that did not land again, and never resends an unconfirmed one', async ({
  app,
  launchApp,
  page,
  pageErrors,
  dav,
}) => {
  await directSignIn(page)
  const form = await openNewEvent(page)
  await pick(form, 'Calendar', 'Direct Personal')
  await form.getByPlaceholder('Add title').fill('Lost create')
  dav.state.loseWrite = 'offline'
  await form.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => dav.state.mode).toBe('offline')
  await app.close()

  await afterRestart(launchApp, pageErrors, async (reopened) => {
    await expect(calendarEvents(reopened, 'Lost create')).toHaveCount(1)
    dav.state.mode = 'ok'
    await reopened.evaluate(async () => window.e2eCalendar.refresh())
    const event = calendarEvents(reopened, 'Lost create')
    await expect(event).not.toHaveClass(/is-saving/u)
    expect(dav.writes).toHaveLength(1)

    // The answer is lost and the event is still at the revision the edit was made on: it did not land,
    // so the same conditional request goes out again.
    const edit = await openEditEvent(reopened, 'Lost create')
    await edit.getByPlaceholder('Add title').fill('Sent again')
    dav.state.loseWrite = 'not-applied'
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => dav.writes.length).toBeGreaterThanOrEqual(2)
    await reopened.evaluate(async () => window.e2eCalendar.refresh())
    const resent = calendarEvents(reopened, 'Sent again')
    await expect(resent).not.toHaveClass(/is-saving/u)
    expect(dav.writes).toHaveLength(3)
    expect(dav.writes[2]?.condition).toBe(dav.writes[1]?.condition)

    // The answer is lost and the event changed to something else: MyCal cannot tell, and sends nothing more.
    const unsure = await openEditEvent(reopened, 'Sent again')
    await unsure.getByPlaceholder('Add title').fill('Unconfirmed title')
    dav.state.loseWrite = 'changed'
    await unsure.getByRole('button', { name: 'Save' }).click()
    await expect(reopened.getByRole('status').filter({ hasText: 'may have applied' })).toBeVisible()
    await reopened.evaluate(async () => window.e2eCalendar.refresh())
    expect(dav.writes).toHaveLength(4)
    await expect(calendarEvents(reopened, 'Unconfirmed title')).toHaveCount(0)
  })
})

test('answers the direct account copy and sends one conditional write even when its response is lost', async ({
  page,
  dav,
  macFile,
}) => {
  writeMacData(macFile, {
    ...MAC_HOME,
    events: [
      {
        ...macEvent('mac-invitation', 'Direct invitation', 14, 15),
        uid: 'direct-meeting',
        editable: false,
        response: 'pending',
      },
    ],
  })
  const event = calendarEvents(page, 'Direct invitation')
  await event.click()
  await expect(page.getByText('Answer this invitation in Apple Calendar.')).toBeVisible()
  await page.keyboard.press('Escape')
  dav.set(
    'meeting.ics',
    icsEvent(
      'direct-meeting',
      'Direct invitation',
      today(14),
      today(15),
      'ORGANIZER:mailto:outside@example.test',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:alias@example.test',
    ),
  )
  await directSignIn(page)
  await expect(page.getByRole('checkbox', { name: 'Home' })).toBeChecked()
  await expect(event).toHaveCount(2)
  const box = await event.first().boundingBox()
  assert.ok(box)
  const clickStack = async (): Promise<void> => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await clickStack()
  await expect(page.getByText('Reply as alias@example.test')).toBeVisible()
  dav.state.loseWrite = true
  await page.getByRole('radiogroup', { name: 'Going?' }).getByRole('radio', { name: 'Yes' }).click()
  await expect.poll(() => dav.resources.get('meeting.ics')?.body).toContain('PARTSTAT=ACCEPTED')
  await expect
    .poll(async () =>
      page.evaluate(async (start) => {
        const end = new Date(Date.parse(start) + 86_400_000).toISOString()
        const { events } = await window.e2eCalendar.events(start, end)
        return events.find((item) => item.id === 'meeting.ics')?.response
      }, today(0)),
    )
    .toBe('accepted')
  expect(dav.writes).toHaveLength(1)
  expect(dav.writes[0]?.condition).toBe('"1"')

  await clickStack()
  dav.state.mode = 'offline'
  await page.getByRole('radiogroup', { name: 'Going?' }).getByRole('radio', { name: 'Maybe' }).click()
  await expect(page.locator('#toast')).toContainText('No response from iCloud')
  dav.state.mode = 'ok'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  expect(dav.writes).toHaveLength(1)
  expect(dav.resources.get('meeting.ics')?.body).toContain('PARTSTAT=ACCEPTED')
})

test('uses advertised iCloud scheduling for organizer actions without a silent option', async ({ page, dav }) => {
  await directSignIn(page)
  const form = await openNewEvent(page)
  await pick(form, 'Calendar', 'Direct Personal')
  await form.getByPlaceholder('Add title').fill('Organized in MyCal')
  await form.getByLabel('Add a guest').fill('keep@example.test')
  await form.getByLabel('Add a guest').press('Enter')
  await form.getByLabel('Add a guest').fill('remove@example.test')
  await pick(form, 'Repeat', 'Every week')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('iCloud meetings with guests cannot repeat in MyCal.')).toBeVisible()
  await expect(form.getByPlaceholder('Add title')).toHaveValue('Organized in MyCal')
  await pick(form, 'Repeat', 'Does not repeat')
  await form.getByRole('button', { name: 'Save' }).click()
  const invite = page.getByRole('dialog', { name: 'Invite guests to this iCloud meeting?' })
  await expect(invite.getByText('iCloud may notify', { exact: false })).toBeVisible()
  await expect(invite.getByRole('button', { name: 'Don’t send' })).toHaveCount(0)
  await invite.getByRole('button', { name: 'Continue' }).click()
  const event = calendarEvents(page, 'Organized in MyCal')
  await expect(event).toBeVisible()
  const created = [...dav.resources][0]
  assert.ok(created)
  const [name, initial] = created
  expect(initial.body).toContain(`ORGANIZER:mailto:${EMAIL_ICLOUD}`)
  expect(initial.body).toContain('mailto:keep@example.test')
  expect(initial.body).toContain('mailto:remove@example.test')

  const edit = await openEditEvent(page, 'Organized in MyCal')
  await edit.getByPlaceholder('Add title').fill('Rescheduled in MyCal')
  await edit.getByRole('button', { name: 'Remove remove@example.test' }).click()
  await edit.getByLabel('Add a guest').fill('added@example.test')
  await edit.getByLabel('Start time').fill('00:30')
  await edit.getByLabel('End time').fill('01:30')
  await edit.getByRole('button', { name: 'Save' }).click()
  await page
    .getByRole('dialog', { name: 'Change this iCloud meeting?' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await expect.poll(() => dav.resources.get(name)?.body).toContain('mailto:added@example.test')
  const updated = dav.resources.get(name)
  assert.ok(updated)
  expect(updated.body).toContain('SEQUENCE:1')
  expect(updated.body).not.toContain('mailto:remove@example.test')
  expect(updated.body).toContain('mailto:keep@example.test')

  await calendarEvents(page, 'Rescheduled in MyCal').click()
  await eventDetails(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await eventDetails(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Cancel this iCloud meeting?' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await expect.poll(() => dav.resources.has(name), AFTER_UNDO).toBe(false)
  expect(dav.writes.map(({ method, condition }) => [method, condition])).toEqual([
    ['PUT', '*'],
    ['PUT', '"1"'],
    ['DELETE', '"2"'],
  ])
})

test('moves a guest-free event on an iCloud calendar that advertises MOVE', async ({ page, dav }) => {
  dav.state.archive = true
  dav.set('move.ics', icsEvent('move-uid', 'Move to archive', today(12), today(13)))
  await directSignIn(page)
  await calendarEvents(page, 'Move to archive').click({ button: 'right' })
  await chooseFromMenu(page, ['Change calendar', `Archive · ${EMAIL_ICLOUD}`])
  await expect.poll(() => dav.resources.has('archive/move.ics')).toBe(true)
  expect(dav.resources.has('move.ics')).toBe(false)
  expect(dav.writes.map(({ method, condition }) => [method, condition])).toEqual([['MOVE', '"1"']])
})

test('creates an iCloud event from the form, rejects a stale edit, and supports undo before sending a delete', async ({
  page,
  dav,
}) => {
  await directSignIn(page)
  await expect(page.locator('#account-list')).toContainText('Direct Personal')
  const form = await openNewEvent(page)
  await pick(form, 'Calendar', 'Direct Personal')
  await form.getByPlaceholder('Add title').fill('Direct new event')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(calendarEvents(page, 'Direct new event')).toBeVisible()
  const item = [...dav.resources][0]
  assert.ok(item)
  const [name, { body }] = item
  expect(dav.writes).toMatchObject([{ method: 'PUT', condition: '*' }])

  const edit = await openEditEvent(page, 'Direct new event')
  dav.state.mode = 'offline'
  await edit.getByPlaceholder('Add title').fill('Stale rename')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(calendarEvents(page, 'Stale rename')).toBeVisible()
  dav.set(name, body.replace('SUMMARY:Direct new event', 'SUMMARY:External rename'))
  dav.state.mode = 'ok'
  await page.evaluate(async () => window.e2eCalendar.refresh())
  const conflict = page.getByRole('status').filter({ hasText: 'The iCloud event changed' })
  await expect(conflict).toBeVisible()
  await page.reload()
  await expect(conflict).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(conflict).toHaveCount(0)
  await expect(calendarEvents(page, 'External rename')).toBeVisible()
  expect(dav.writes).toHaveLength(1)

  await deleteEvent(page, 'External rename')
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
  await expect(calendarEvents(page, 'External rename')).toBeVisible()
  expect(dav.writes).toHaveLength(1)
  await deleteEvent(page, 'External rename')
  await expect.poll(() => dav.resources.has(name), AFTER_UNDO).toBe(false)
  expect(dav.writes[1]).toMatchObject({ method: 'DELETE', condition: '"2"' })
})

/**
 * MyCal asks iCloud what changed on a timer, once a second in tests, and a test can only wait for that
 * request to arrive. On a busy machine a few polls take longer than the usual five seconds.
 */
const NEXT_POLL = { timeout: 20_000 }

test('keeps the collection cursor on incomplete deltas and rebuilds after token expiry', async ({ page, dav }) => {
  dav.state.sync = true
  const seriesUid = 'changed-series'
  const allOccurrences = (title: string, count: number): string =>
    icsEvent(seriesUid, title, today(12), today(13), `RRULE:FREQ=DAILY;COUNT=${count}`)
  dav.set('series.ics', allOccurrences('Original series', 2))
  await directSignIn(page)
  await expect.poll(() => dav.syncRequests, NEXT_POLL).toContain('1')
  const titles = async (): Promise<string[]> =>
    page.evaluate(async (start) => {
      const end = new Date(Date.parse(start) + 3 * 86_400_000).toISOString()
      const result = await window.e2eCalendar.events(start, end)
      return result.events.filter(({ uid }) => uid === 'changed-series').map(({ title }) => title)
    }, today(0))
  await expect.poll(titles).toEqual(['Original series', 'Original series'])

  dav.state.rangeUnavailable = true
  dav.state.mode = 'partial'
  const before = dav.syncRequests.length
  dav.set('series.ics', allOccurrences('Updated series', 1))
  await expect.poll(() => dav.syncRequests.length, NEXT_POLL).toBeGreaterThan(before + 1)
  expect(dav.syncRequests.slice(before)).not.toContain('2')
  expect(await titles()).toEqual(['Original series', 'Original series'])
  dav.state.mode = 'ok'
  await expect.poll(() => dav.syncRequests, NEXT_POLL).toContain('2')
  await expect.poll(titles).toEqual(['Updated series'])

  dav.remove('series.ics')
  await expect.poll(() => dav.syncRequests, NEXT_POLL).toContain('3')
  await expect.poll(titles).toEqual([])
  dav.state.expireToken = true
  dav.state.rangeUnavailable = false
  dav.set('series.ics', allOccurrences('Rebuilt series', 1))
  await expect.poll(() => dav.syncRequests, NEXT_POLL).toContain('4')
  await expect.poll(titles).toEqual(['Rebuilt series'])
})

test('polls with no window and opens the occurrence from its alert', async ({ app, page, dav }) => {
  await page.evaluate(
    async ({ email, password }) => {
      await window.e2eCalendar.connectICloud(email, password)
      await window.e2eCalendar.setNotifications({ enabled: true, use24Hour: false, muted: [] })
    },
    { email: EMAIL_ICLOUD, password: PASSWORD_ICLOUD },
  )
  await closeAllWindows(app)

  const start = Date.now() + 60_000 + 12_000
  dav.set(
    'reminder.ics',
    icsEvent(
      'reminder-series',
      'Reminder from direct iCloud',
      new Date(start).toISOString(),
      new Date(start + 30 * 60_000).toISOString(),
      'RRULE:FREQ=DAILY;COUNT=2',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Alert',
      'TRIGGER:-PT1M',
      'END:VALARM',
    ),
  )
  await expect
    .poll(async () => (await desktop(app)).notifications, { timeout: 27_000 })
    .toEqual([{ title: 'Reminder from direct iCloud', body: expect.stringMatching(/^In 1 minute, at /u) }])
  await clickNotification(app, 0, 'body')
  const reopened = await app.firstWindow()
  // A window that opens from nothing takes its time on a slow machine: the calendar first, then the event.
  await reopened.locator(DAY_NUMBER).first().waitFor()
  await expect(eventDetails(reopened).getByRole('heading', { name: 'Reminder from direct iCloud' })).toBeVisible()
})

/** Connects the iCloud account and blocks Google's "Standup" on its first writable calendar. */
const blockStandupOnICloud = async (
  page: Page,
  mode: 'busy' | 'details',
): Promise<{ sourceId: string; id: string; previous: EventFields }> =>
  page.evaluate(
    async ({ email, password, start, end, as }) => {
      await window.e2eCalendar.connectICloud(email, password)
      const { accounts } = await window.e2eCalendar.listAccounts()
      const target = accounts
        .find((account) => account.provider === 'icloud')
        ?.calendars.find((calendar) => calendar.writable)
      const { events } = await window.e2eCalendar.events(start, end)
      const original = events.find((event) => event.id === 'standup')
      if (!target || !original) throw new Error('Missing fixture calendars')
      const { id, sourceId, title, busy, allDay, start: from, end: until } = original
      const previous = { title, busy, allDay, start: from, end: until }
      await window.e2eCalendar.blockEvent({ sourceId, id }, previous, target.id, as)
      return { sourceId, id, previous }
    },
    { email: EMAIL_ICLOUD, password: PASSWORD_ICLOUD, start: today(0), end: today(23), as: mode },
  )

test('follows a Google event on a direct iCloud block, and leaves the block alone once it is a meeting', async ({
  page,
  dav,
}) => {
  await signIn(page)
  const setup = await blockStandupOnICloud(page, 'details')
  const block = [...dav.resources][0]
  assert.ok(block, 'No block was created')
  const [name] = block
  const update = async (nextTitle: string, before = setup.previous): ReturnType<CalendarApi['updateEvent']> =>
    page.evaluate(
      async ({ id, sourceId, previous, title }) =>
        window.e2eCalendar.updateEvent({ id, sourceId, previous, fields: { ...previous, title }, scope: 'this' }),
      { ...setup, previous: before, title: nextTitle },
    )
  await update('Moved standup')
  await expect.poll(() => dav.resources.get(name)?.body).toContain('SUMMARY:Moved standup')
  const { body } = block[1]
  const latest = dav.resources.get(name)
  assert.ok(latest)
  expect(latest.body).not.toBe(body)
  dav.set(
    name,
    latest.body.replace(
      'END:VEVENT',
      'ORGANIZER:mailto:other@example.test\r\nATTENDEE:mailto:guest@example.test\r\nEND:VEVENT',
    ),
  )
  await update('Renamed meeting', { ...setup.previous, title: 'Moved standup' })
  // Sync and the engine run each second in a test: a few turns, and the block is still as it was.
  await page.waitForTimeout(3000)
  expect(dav.writes).toHaveLength(2)
  expect(dav.resources.get(name)?.body).toContain('SUMMARY:Moved standup')
})

test('asks about the blocks made from an account’s events when the account is removed, and deletes them', async ({
  app,
  page,
  dav,
}) => {
  await signIn(page)
  await blockStandupOnICloud(page, 'busy')
  await expect.poll(() => dav.resources.size).toBe(1)

  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Accounts')
  await settings.getByRole('button', { name: `Sign out: ${EMAIL}` }).click()
  await page
    .getByRole('dialog', { name: `Remove ${EMAIL} from this computer?` })
    .getByRole('button', { name: 'Remove' })
    .click()
  const question = page.getByRole('dialog', { name: 'Delete the blocks made from this account’s events?' })
  await expect(question).toContainText(`At least 1 block on other calendars was made from events of ${EMAIL}.`)
  await question.getByRole('button', { name: 'Delete them' }).click()
  await expect.poll(() => dav.resources.size).toBe(0)
  await expect(settings).not.toContainText(`Sign out: ${EMAIL}`)
})
