import { clickMenuItem, DAY_NUMBER, expect, profileSql, settingsAt, test } from './app'

test.use({ updates: true })

test.describe('without an update feed', () => {
  test.use({ updates: false })

  test('Check now reports that checks are unavailable', async ({ app, page, google }) => {
    await clickMenuItem(app, 'settings')
    const about = await settingsAt(page, 'About')
    await about.getByRole('button', { name: 'Check now' }).click()
    await expect(about.getByText('Update checks are unavailable in this build.')).toBeVisible()
    expect(google.updateChecks).toBe(0)
  })
})

test('a reload restores the saved update choice without checking twice or offering a downgrade', async ({
  app,
  page,
  google,
}) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  // A window can close before it caches the setting the main process saved.
  await page.evaluate(() => localStorage.setItem('settings', JSON.stringify({ checkForUpdates: false })))
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await clickMenuItem(app, 'settings')
  const general = await settingsAt(page, 'General')
  await expect(general.getByRole('switch', { name: 'Check for updates automatically' })).toBeChecked()
  expect(google.updateChecks).toBe(1)
  await expect(page.locator('#update-banner')).toHaveCount(0)
})

test('a failed opt-out stays on until the user can save it', async ({ app, page, google, launchApp }) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  // Reject only this preference in the test profile so the rest of the app can keep using SQLite.
  profileSql(
    app,
    `CREATE TRIGGER reject_update_choice BEFORE INSERT ON settings WHEN NEW.name = 'automatic-updates'
    BEGIN SELECT RAISE(ABORT, 'e2e: failed setting'); END;`,
  )
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  const toggle = settings.getByRole('switch', { name: 'Check for updates automatically' })
  await toggle.click()
  const failure = settings.getByRole('alert').filter({ hasText: 'Could not save' })
  await expect(failure).toBeVisible()
  await expect(toggle).toBeChecked()
  profileSql(app, 'DROP TRIGGER reject_update_choice')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(failure).toHaveCount(0)
  await app.close()

  const restarted = await launchApp()
  try {
    const window = await restarted.firstWindow()
    await expect(window.locator(DAY_NUMBER).first()).toBeVisible()
    await clickMenuItem(restarted, 'settings')
    const general = await settingsAt(window, 'General')
    await expect(general.getByRole('switch', { name: 'Check for updates automatically' })).not.toBeChecked()
    expect(google.updateChecks).toBe(1)
  } finally {
    await restarted.close()
  }
})

test('the app menu and Settings can check with automatic updates off', async ({ app, page, google }) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  // The switch reflects the answer from SQLite, not the click.
  const automatic = settings.getByRole('switch', { name: 'Check for updates automatically' })
  await automatic.click()
  await expect(automatic).not.toBeChecked()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await clickMenuItem(app, 'check-for-updates')
  await expect(page.getByText('Up to date.', { exact: true })).toBeVisible()
  expect(google.updateChecks).toBe(2)
  await clickMenuItem(app, 'settings')
  const about = await settingsAt(page, 'About')
  await about.getByRole('button', { name: 'Check now' }).click()
  await expect(about.getByText('Up to date.')).toBeVisible()
  expect(google.updateChecks).toBe(3)
  await settingsAt(page, 'General')
  await automatic.click()
  await expect(automatic).toBeChecked()
  await expect.poll(() => google.updateChecks).toBe(4)
})

test('Settings says that a check is running until the answer comes', async ({ app, page, google }) => {
  await expect.poll(() => google.updateChecks).toBe(1)
  await clickMenuItem(app, 'settings')
  const about = await settingsAt(page, 'About')
  const check = about.getByRole('button', { name: 'Check now' })
  await check.click()
  await expect(about.getByText('Up to date.')).toBeVisible()
  // A new version downloads during a check, which can take minutes.
  const { promise, resolve: answer } = Promise.withResolvers<void>()
  google.updateGate = promise
  await check.click()
  await expect(about.getByText('Checking for updates…')).toBeVisible()
  await expect(about.getByText('Up to date.')).toHaveCount(0)
  answer()
  await expect(about.getByText('Up to date.')).toBeVisible()
})
