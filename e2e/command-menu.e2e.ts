import { clickMenuItem, expect, shownDays, signIn, test } from './app'

test('goes to a typed date and switches the view from the command menu', async ({ app, page }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const command = menu.getByRole('searchbox', { name: 'Command' })

  await clickMenuItem(app, 'command-menu')
  await command.fill('1 feb 2027')
  await expect(menu.getByRole('option').first()).toHaveText(/^Go to Monday, .*2027/u)
  await command.press('Enter')
  await expect(menu).toBeHidden()
  await expect(page.locator('#title')).toHaveText(/February\s*2027/u)

  await clickMenuItem(app, 'command-menu')
  await command.fill('day view')
  await command.press('Enter')
  await expect.poll(async () => shownDays(page)).toHaveLength(1)
})
