import type { ElectronApplication } from '@playwright/test'

import { chooseFromMenu, expect, test } from './app'

async function resize(app: ElectronApplication, width: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, to) => {
    BrowserWindow.getAllWindows()[0]?.setSize(to, 820)
  }, width)
}

test('adds, renames, reorders and removes time zones from the grid corner', async ({ page }) => {
  const names = page.locator('.nt-zone-name')
  await expect(names).toHaveCount(1)

  await page.getByRole('button', { name: 'Add time zone' }).click()
  await page.getByRole('searchbox', { name: 'Search time zones' }).fill('los ang')
  await expect(page.getByRole('option').first()).toContainText('Los Angeles')
  await expect(page.getByRole('option').first()).toContainText(/GMT-[78]/u)
  await page.keyboard.press('Enter')
  await expect(names).toHaveCount(2)
  await expect(names.first()).toHaveText(/^P[SD]T$/u)
  const eight = page.locator('.nt-slot-label').filter({ hasText: /08:00/u }).first()
  await expect(eight.locator('.nt-zone-time')).toHaveCount(2)

  await names.first().click()
  await chooseFromMenu(page, ['Rename…'])
  await page.getByRole('textbox', { name: 'Name' }).fill('SF')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(names.first()).toHaveText('SF')

  await names.first().dragTo(names.last())
  await expect(names.last()).toHaveText('SF')

  await names.last().click()
  await chooseFromMenu(page, ['Remove'])
  await expect(names).toHaveCount(1)
})

test("shows only this Mac's hours in a narrow window, and the other zones again when it is wider", async ({
  app,
  page,
}) => {
  const names = page.locator('.nt-zone-name')
  await page.getByRole('button', { name: 'Add time zone' }).click()
  await page.getByRole('searchbox', { name: 'Search time zones' }).fill('tokyo')
  await page.keyboard.press('Enter')
  await expect(names).toHaveCount(2)
  const eight = page.locator('.nt-slot-label').filter({ hasText: /08:00/u }).first()

  await resize(app, 700)
  await expect(names).toHaveCount(1)
  await expect(eight.locator('.nt-zone-time')).toHaveCount(1)

  await resize(app, 1280)
  await expect(names).toHaveCount(2)
  await expect(eight.locator('.nt-zone-time')).toHaveCount(2)
})
