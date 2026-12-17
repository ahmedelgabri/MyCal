import { clickMenuItem, DAY_NUMBER, expect, settingsAt, test } from './app'

test.use({ updates: true })

test('checks once per launch, not when reopening a window, and never offers a downgrade', async ({ page, google }) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  expect(google.updateChecks).toBe(1)
  await expect(page.locator('#update-banner')).toHaveCount(0)
})

test('turning off automatic checks still allows Check now', async ({ app, page, google }) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  await settings.getByRole('switch', { name: 'Check for updates automatically' }).uncheck()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await clickMenuItem(app, 'settings')
  const about = await settingsAt(page, 'About')
  await about.getByRole('button', { name: 'Check now' }).click()
  await expect(about.getByText('Up to date.')).toBeVisible()
  expect(google.updateChecks).toBe(2)
  await settingsAt(page, 'General')
  await settings.getByRole('switch', { name: 'Check for updates automatically' }).check()
  await expect.poll(() => google.updateChecks).toBe(3)
})
