import { clickMenuItem, desktop, EMAIL, expect, signIn, test, calendarEvents, settingsAt } from './app'

test('copies debug info without events or addresses, and opens a new issue', async ({ app, page, google }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  // A problem for the report: Google stops answering.
  google.offline = true
  await page.reload()
  await expect(page.locator('#sync-status')).toContainText('Offline')

  await clickMenuItem(app, 'copy-debug-info')
  await expect(page.locator('#toast')).toContainText('Debug info copied')
  const report = (await desktop(app)).clipboard
  expect(report).toContain('Google accounts: 1')
  expect(report).toContain('Sync offline')
  expect(report).not.toContain(EMAIL)
  expect(report).not.toContain('Standup')

  await clickMenuItem(app, 'settings')
  const about = await settingsAt(page, 'About')
  await about.getByRole('button', { name: 'Copy debug info' }).click()
  await expect(page.locator('#toast')).toContainText('Debug info copied')
  await expect(about.getByRole('button', { name: 'Copied' })).toBeVisible()
  await page.keyboard.press('Escape')

  await clickMenuItem(app, 'report-problem')
  await expect
    .poll(async () => (await desktop(app)).opened)
    .toEqual(['https://github.com/ahmedelgabri/MyCal/issues/new/choose'])
})
