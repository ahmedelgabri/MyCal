import { calendarEvents, clickMenuItem, copied, expect, ON_PURPOSE, signIn, test } from './app'

test('shows events from a signed-in Google account', async ({ page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
})

test('puts what fails in the window in the debug report', async ({ app, page }) => {
  const failure = `${ON_PURPOSE}a failure`
  const lost = `${ON_PURPOSE}a Promise no one waits for`
  await page.evaluate(
    ([thrown, rejected]) => {
      reportError(new Error(thrown))
      void Promise.reject(new Error(rejected))
    },
    [failure, lost],
  )
  await expect
    .poll(async () => {
      await clickMenuItem(app, 'copy-debug-info')
      return copied(app)
    })
    .toContain(`Window: Error: ${failure}`)
  expect(await copied(app)).toContain(`Window: Error: ${lost}`)
})
