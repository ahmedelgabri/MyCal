import type { Page } from '@playwright/test'

import type { CalendarApi } from '../src/shared/api'
import {
  installE2eCalendar,
  accountFlow,
  calendarEvents,
  clickMenuItem,
  nextChannel,
  copied,
  deleteEvent,
  expect,
  MAC_HOME,
  macEvent,
  openEditEvent,
  openNewEvent,
  pick,
  signIn,
  test as base,
  timedEvent,
  today,
} from './app'
import { EMAIL_ICLOUD, PASSWORD_ICLOUD, icsEvent, startFakeICloud } from './fake-icloud'
import type { DesktopApp } from './webkit'

const buildCommit = process.env['MAIN_VITE_COMMIT'] ?? 'local build'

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
  const report = await copied(app)
  expect(report).toMatch(nextChannel ? /^MyCal Next: \d+\.\d+\.\d+-next\.\d+$/mu : /^MyCal: \d+\.\d+\.\d+$/mu)
  expect(report).toContain(`Commit: ${buildCommit}`)
  expect(report).toContain('Google calendars: 3')
  expect(report).toContain('iCloud accounts: 1')
  expect(report).toContain('iCloud calendars: 2')
  expect(report).not.toContain(EMAIL_ICLOUD)
  expect(report).not.toContain(PASSWORD_ICLOUD)
  expect(report).not.toContain('/123/calendars/')
})

/** MyCal's next start with the same profile: runs `use` in its window, then quits it. */
async function afterRestart(
  launchApp: () => Promise<DesktopApp>,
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
