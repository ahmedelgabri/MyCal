import { clickMenuItem, expect, test, DAY_NUMBER } from './app'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`

test.use({ appVersion: '0.2.0-412.g1a2b3c4' })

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
