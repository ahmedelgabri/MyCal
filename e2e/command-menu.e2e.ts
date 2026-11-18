import { clickMenuItem, expect, shownDays, signIn, test } from './app'

test('goes to a typed date, switches the view and hides a calendar from the command menu', async ({ app, page }) => {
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

  await clickMenuItem(app, 'command-menu')
  await command.fill('today')
  await command.press('Enter')
  await clickMenuItem(app, 'command-menu')
  await command.fill('hide e2e')
  await menu.getByRole('option', { name: /^Hide e2e@example\.com/u }).click()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(0)
})
