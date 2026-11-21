import { boxOf, calendarEvents, clickMenuItem, expect, shownDays, signIn, test } from './app'

test('goes to a typed date and switches the view from the command menu', async ({ app, page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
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

test('keeps its size and its place while the list of results changes', async ({ app, page }) => {
  // No growing as it appears, so its box can be measured at once.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page)
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const command = menu.getByRole('searchbox', { name: 'Command' })
  await clickMenuItem(app, 'command-menu')
  await expect(menu.getByRole('option').first()).toBeVisible()
  const atFirst = await boxOf(menu)

  await command.fill('day view')
  // Fewer results than at first.
  await expect(menu.getByRole('option')).toHaveCount(2)
  expect(await boxOf(menu)).toEqual(atFirst)

  await command.fill('no such thing')
  await expect(menu.getByText('Nothing matches “no such thing”.')).toBeVisible()
  expect(await boxOf(menu)).toEqual(atFirst)
})
