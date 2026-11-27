import { lstat } from 'node:fs/promises'
import path from 'node:path'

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

  await command.fill('import')
  // Fewer results than at first.
  await expect(menu.getByRole('option')).toHaveCount(1)
  expect(await boxOf(menu)).toEqual(atFirst)

  await command.fill('no such thing')
  await expect(menu.getByText('Nothing matches “no such thing”.')).toBeVisible()
  expect(await boxOf(menu)).toEqual(atFirst)
})

test('changes settings from the command menu: a switch, a choice in a second step, and a field in Settings', async ({
  app,
  page,
}) => {
  await signIn(page)
  await expect.poll(async () => shownDays(page)).toHaveLength(7)
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const command = menu.getByRole('searchbox', { name: 'Command' })

  await clickMenuItem(app, 'command-menu')
  await command.fill('weekends')
  await expect(menu.getByRole('option', { name: /Show weekends/u })).toContainText('On')
  await command.press('Enter')
  await expect(menu).toBeHidden()
  await expect.poll(async () => shownDays(page)).toHaveLength(5)

  await clickMenuItem(app, 'command-menu')
  await command.fill('week starts')
  await command.press('Enter')
  await expect(menu.getByRole('listbox', { name: 'Week starts on' })).toBeVisible()
  await expect(menu.getByRole('option', { selected: true })).toHaveText('Monday')
  // Backspace in the empty field goes back to what was typed.
  await command.press('Backspace')
  await expect(command).toHaveValue('week starts')
  await command.press('Enter')
  await command.fill('sun')
  await command.press('Enter')
  await expect(menu).toBeHidden()
  await expect(page.locator('[data-weekday]').first()).toHaveText('S')

  await clickMenuItem(app, 'command-menu')
  await command.fill('working hours end')
  await expect(menu.getByRole('option').first()).toContainText('In Settings')
  await command.press('Enter')
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByRole('tab', { name: 'Calendar', selected: true })).toBeVisible()
  await expect(settings.getByLabel('Working hours end')).toBeFocused()
})

test('installs the mycal command from the command menu', async ({ app, page }) => {
  const link = path.join(
    await app.evaluate(({ app: electron }) => electron.getPath('userData')),
    'usr-local-bin',
    'mycal',
  )
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const command = menu.getByRole('searchbox', { name: 'Command' })
  await clickMenuItem(app, 'command-menu')
  await command.fill('mycal')
  await expect(menu.getByRole('option').first()).toHaveText(/Install the mycal command…/u)
  await command.press('Enter')
  await expect
    .poll(async () =>
      lstat(link).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true)

  await clickMenuItem(app, 'command-menu')
  await command.fill('mycal')
  await expect(menu.getByRole('option').first()).toHaveText(/Remove the mycal command…/u)
})
