import type { Locator, Page } from '@playwright/test'

import { clickMenuItem, day, expect, signIn, EMAIL, test, today, calendarEvents, onTauri, settingsAt } from './app'
import type { FakeCalendar } from './fake-google'
import type { DesktopApp } from './webkit'

async function openSettings(app: DesktopApp): Promise<void> {
  await clickMenuItem(app, 'settings')
}

async function signOut(page: Page, accounts: Locator): Promise<void> {
  await accounts.getByRole('button', { name: `Sign out: ${EMAIL}` }).click()
  await page
    .getByRole('dialog', { name: `Remove ${EMAIL} from this computer?` })
    .getByRole('button', { name: 'Remove' })
    .click()
}

const withDeclinedInvite = (calendars: FakeCalendar[]): void => {
  calendars[0]?.events.push({
    id: 'skipped',
    summary: 'Skipped review',
    start: { dateTime: new Date(new Date().setHours(15, 0, 0, 0)).toISOString() },
    end: { dateTime: new Date(new Date().setHours(16, 0, 0, 0)).toISOString() },
    attendees: [{ self: true, responseStatus: 'declined' }],
  })
}

test('General settings name the command for this installation', async ({ app, page }) => {
  await openSettings(app)
  const general = await settingsAt(page, 'General')
  await expect(general.getByText(onTauri ? 'mycal-next' : 'mycal', { exact: true })).toBeVisible()
})

test('uses MyCal’s animation setting regardless of the system motion preference', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const panel = page.getByRole('complementary')
  await expect(panel).not.toHaveCSS('transition-duration', '0s')
  await openSettings(app)
  const appearance = await settingsAt(page, 'Appearance')
  const animations = appearance.getByRole('radiogroup', { name: 'Animations' })
  await expect(animations.getByRole('radio', { name: 'On' })).toBeChecked()
  await animations.getByRole('radio', { name: 'Off' }).click()
  await page.keyboard.press('Escape')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await expect(panel).toHaveCSS('transition-duration', '0s')
})

test('secondary dates follow the selected day without replacing today or the week', async ({ app, page }) => {
  const choose = async (label: string): Promise<void> => {
    await openSettings(app)
    const panel = await settingsAt(page, 'Calendar')
    await panel.getByRole('combobox', { name: 'Secondary calendar' }).click()
    await page.getByRole('option', { name: label, exact: true }).click()
    const language = panel.getByRole('radiogroup', { name: 'Hijri date language' })
    const arabic = language.getByRole('radio', { name: 'العربية' })
    if (label === 'Hijri (Umm al-Qura)') await arabic.click()
    if (label === 'Hijri (Civil)') await expect(arabic).toBeChecked()
    if (!label.startsWith('Hijri')) await expect(language).toBeHidden()
    await page.keyboard.press('Escape')
  }
  const mini = page.locator('#mini')
  const selected = mini.locator('.mini-head output')
  await choose('Hijri (Umm al-Qura)')
  await page.reload()
  await expect(selected.locator('bdi')).toHaveText(/[٠-٩]/u)
  await expect(page.locator('.nt-day-header:has(.is-today) .secondary-date')).toHaveText(/[٠-٩]/u)
  const target = mini.locator('.mini-day.is-in-range:not(.is-today)').first()
  const date = await target.innerText()
  await target.click()
  await expect(selected.locator('span')).toContainText(date)
  await expect(mini.locator('.mini-day.is-today')).toHaveText(String(new Date().getDate()))
  await expect(mini.locator('.mini-day.is-in-range')).toHaveCount(7)
  await page.keyboard.press('d')
  await expect(page.locator('.nt-day-header:has(.is-today) .secondary-date')).toContainText('هـ')
  await page.keyboard.press('4')
  await expect(page.locator('.nt-day-header:has(.is-today) .secondary-date')).toHaveText(/^[٠-٩]+(?: .+)?$/u)
  await page.keyboard.press('m')
  await expect(page.locator('.title .secondary-date')).toContainText('هـ')
  await expect(page.locator('.nt-month-cell.is-today .secondary-date')).toHaveText(/[٠-٩]/u)
  await expect(mini.locator('.mini-day.is-in-range')).toHaveCount(7)
  await choose('Persian')
  await expect(selected.locator('bdi')).not.toHaveText('')
  await choose('Hijri (Civil)')
  await expect(selected.locator('bdi')).toHaveText(/[٠-٩]/u)
  await choose('None')
  await expect(mini.locator('output')).toHaveCount(0)
  await expect(mini.locator('.mini-title strong')).toBeVisible()
})

test('remembers settings after a reload', async ({ app, page, google }) => {
  withDeclinedInvite(google.calendars)
  await signIn(page)
  await openSettings(app)
  await (await settingsAt(page, 'Events')).getByRole('switch', { name: 'Show declined events' }).check()
  await page.reload()
  await expect(calendarEvents(page, 'Skipped review')).toBeVisible()
})

test('opens Week one day before the configured start and carries the visible date into Day', async ({ app, page }) => {
  await signIn(page)
  const firstInView = async (): Promise<string | null> =>
    page.locator('.nt-day-header').evaluateAll((all: HTMLElement[]) => {
      const left = document.querySelector('.nt-corner')?.getBoundingClientRect().right ?? 0
      const first = all.find((el) => el.getBoundingClientRect().left >= left - 1)
      return first?.dataset['date'] ?? null
    })
  const startWeekOn = async (weekday: string): Promise<void> => {
    await openSettings(app)
    await (await settingsAt(page, 'Calendar')).getByRole('radio', { name: weekday, exact: true }).click()
    await page.keyboard.press('Escape')
  }
  const toggleWeekends = async (): Promise<void> => {
    await openSettings(app)
    await (await settingsAt(page, 'Calendar')).getByRole('switch', { name: 'Show weekends' }).click()
    await page.keyboard.press('Escape')
  }
  await startWeekOn('Monday')
  // Two weeks ahead, since a view with today in it opens the next one on today.
  await page.locator('#next').click()
  await page.locator('#next').click()
  const sunday = 14 - new Date().getDay()
  await expect.poll(firstInView).toBe(day(sunday))
  await startWeekOn('Sunday')
  await expect.poll(firstInView).toBe(day(sunday - 1))
  await startWeekOn('Saturday')
  const friday = sunday - 2
  await expect.poll(firstInView).toBe(day(friday))

  await toggleWeekends()
  await expect.poll(firstInView).toBe(day(sunday + 1))
  await page.locator('#next').click()
  await expect.poll(firstInView).toBe(day(sunday + 8))
  await toggleWeekends()
  await expect.poll(firstInView).toBe(day(friday + 7))
  await page.keyboard.press('d')
  await expect(page.locator('#view')).toHaveText('Day')
  await expect.poll(firstInView).toBe(day(friday + 7))
})

test('lists what MyCal reads under Accounts, signs an account out from there, and names the Google project', async ({
  app,
  page,
}) => {
  await signIn(page)
  await openSettings(app)
  const dialog = await settingsAt(page, 'Accounts')
  await expect(dialog).toContainText(`${EMAIL}Google, 2 calendars.`)
  await expect(dialog).toContainText('Built into this MyCal.')

  await signOut(page, dialog)
  await expect(dialog).toContainText('No account yet.')
  await expect(page.locator('#account-list')).not.toContainText(EMAIL)
})

test('signing out the last offline account clears its sync warning', async ({ app, page, google }) => {
  await signIn(page)
  google.offline = true
  await page.evaluate(async () => window.e2eCalendar.listAccounts())
  const status = page.locator('#sync-status')
  await expect(status).toContainText('Offline')
  await openSettings(app)
  const accounts = await settingsAt(page, 'Accounts')
  await signOut(page, accounts)
  await expect(accounts).toContainText('No account yet.')
  await expect(status).toContainText('Connected')
})

test('a reply that waited for the sign-out leaves no sync warning', async ({ page }) => {
  await signIn(page)
  const state = await page.evaluate(
    async ({ account, event }) => {
      const api = window.e2eCalendar
      const removed = api.removeAccount(account)
      const replied = api.respond(event, 'accepted', 'this').then(
        () => 'sent',
        () => 'refused',
      )
      await removed
      return [await replied, (await api.syncStatus()).state]
    },
    {
      account: `google:${EMAIL}`,
      event: { id: 'standup', sourceId: `google:${EMAIL}/${EMAIL}`, start: today(9), end: today(10), allDay: false },
    },
  )
  expect(state).toEqual(['refused', 'ok'])
})

test('a successful calendar sync clears a failed account list even after a source disappears', async ({
  page,
  google,
}) => {
  await signIn(page)
  await page.evaluate(async () => window.e2eCalendar.refresh())
  google.offline = true
  const state = async (): Promise<string> => page.evaluate(async () => (await window.e2eCalendar.syncStatus()).state)
  // A read that began before the connection went can still answer after the account list.
  await expect
    .poll(async () => {
      await page.evaluate(async () => window.e2eCalendar.listAccounts())
      return state()
    })
    .toBe('offline')
  google.offline = false
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect.poll(state).toBe('ok')

  google.offline = true
  await page.evaluate(async () => window.e2eCalendar.refresh())
  await expect.poll(state).toBe('offline')
  google.calendars.pop()
  google.offline = false
  const result = await page.evaluate(
    async ({ start, end, id }) => {
      const api = window.e2eCalendar
      const list = await api.listAccounts()
      await api.refresh()
      const { errors } = await api.events(start, end)
      return {
        active: list.accounts.some((a) => a.calendars.some((c) => c.id === id)),
        failed: errors.some((e) => e.sourceId === id),
      }
    },
    { start: today(0), end: today(23), id: `google:${EMAIL}/team` },
  )
  expect(result).toEqual({ active: false, failed: false })
  expect(await state()).toBe('ok')
})
