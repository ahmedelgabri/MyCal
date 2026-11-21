import { clickMenuItem, expect, settingsAt, test, DAY_NUMBER } from './app'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`

test.use({ appVersion: '0.2.0-412.g1a2b3c4' })

test('says when a newer MyCal is out, links to the release notes, and stays quiet after "Later"', async ({
  page,
  google,
}) => {
  google.cask = cask('0.2.0-413.gabcdef1')
  await page.reload()
  const banner = page.locator('#update-banner')
  await expect(banner).toContainText('MyCal 0.2.0-413.gabcdef1 is out. You have 0.2.0-412.g1a2b3c4.')
  await expect(banner.getByRole('link', { name: 'Release notes' })).toHaveAttribute(
    'href',
    'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.2.0-413.gabcdef1',
  )

  await banner.getByRole('button', { name: 'Later' }).click()
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await expect(banner).toHaveCount(0)
})

test('does not look when Settings turns it off, and says nothing for the release it is', async ({
  app,
  page,
  google,
}) => {
  google.cask = cask('0.2.0-412.g1a2b3c4')
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await expect(page.locator('#update-banner')).toHaveCount(0)

  google.cask = cask('0.2.0-413.gabcdef1')
  await clickMenuItem(app, 'settings')
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('switch', { name: 'Tell me about new versions' })
    .click()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await expect(page.locator('#update-banner')).toHaveCount(0)
})

test('looks for a newer MyCal when asked in Settings, and says what it found', async ({ app, page, google }) => {
  google.cask = cask('0.2.0-412.g1a2b3c4')
  await clickMenuItem(app, 'settings')
  const about = await settingsAt(page, 'About')
  await expect(about).toContainText('Version 0.2.0-412.g1a2b3c4')
  await about.getByRole('button', { name: 'Check now' }).click()
  await expect(about).toContainText('Up to date.')

  google.cask = cask('0.2.0-413.gabcdef1')
  await about.getByRole('button', { name: 'Check now' }).click()
  await expect(about).toContainText('MyCal 0.2.0-413.gabcdef1 is out.')
})
