import { clickMenuItem, expect, signIn, EMAIL, test, calendarEvents, nextChannel, settingsAt } from './app'
import type { FakeCalendar } from './fake-google'
import type { DesktopApp } from './webkit'

async function openSettings(app: DesktopApp): Promise<void> {
  await clickMenuItem(app, 'settings')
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
  await expect(general.getByText(nextChannel ? 'mycal-next' : 'mycal', { exact: true })).toBeVisible()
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

test('remembers settings after a reload', async ({ app, page, google }) => {
  withDeclinedInvite(google.calendars)
  await signIn(page)
  await openSettings(app)
  await (await settingsAt(page, 'Events')).getByRole('switch', { name: 'Show declined events' }).check()
  await page.reload()
  await expect(calendarEvents(page, 'Skipped review')).toBeVisible()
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

  await dialog.getByRole('button', { name: `Sign out: ${EMAIL}` }).click()
  await page
    .getByRole('dialog', { name: `Remove ${EMAIL} from this computer?` })
    .getByRole('button', { name: 'Remove' })
    .click()
  await expect(dialog).toContainText('No account yet.')
  await expect(page.locator('#account-list')).not.toContainText(EMAIL)
})
