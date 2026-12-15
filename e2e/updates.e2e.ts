import { clickMenuItem, expect, test, DAY_NUMBER } from './app'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`

test.use({ appVersion: '0.4.0' })

test('offers the next stable release and links to its tag', async ({ page, google }) => {
  google.cask = cask('0.4.1')
  await page.reload()
  const banner = page.locator('#update-banner')
  await expect(banner).toContainText('MyCal 0.4.1 is out. You have 0.4.0.')
  await expect(banner.getByRole('link', { name: 'Release notes' })).toHaveAttribute(
    'href',
    'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.4.1',
  )
})

test('does not look when Settings turns it off, and says nothing for the release it is', async ({
  app,
  page,
  google,
}) => {
  google.cask = cask('0.4.0')
  await page.reload()
  await expect(page.locator(DAY_NUMBER).first()).toBeVisible()
  await expect(page.locator('#update-banner')).toHaveCount(0)

  google.cask = cask('0.4.1')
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
