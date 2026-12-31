import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { chooseFromMenu, EMAIL, expect, signIn, test } from './app'

test('the sidebar bell and calendar menu share the saved mute setting', async ({ page }) => {
  await signIn(page)
  const row = page.locator(`[data-source-id$="/${EMAIL}"]`)
  const calendar = row.getByRole('checkbox')
  const mute = row.getByRole('button', { name: /^Turn notifications off/u })
  const unmute = row.getByRole('button', { name: /^Turn notifications on/u })
  await row.hover()
  await expect(mute).toHaveCSS('opacity', '1')
  await mute.click()
  await expect(calendar).toBeChecked()
  await page.reload()
  await page.getByRole('main').hover()
  await expect(unmute).toHaveCSS('opacity', '1')
  await calendar.click({ button: 'right' })
  await chooseFromMenu(page, ['Turn notifications on'])
  await page.getByRole('main').hover()
  await expect(mute).toHaveCSS('opacity', '0')
})

test('alert and menu bar choices survive rapid changes for starts without a window', async ({ app, page }) => {
  const stored = (name: string): unknown => {
    const file = path.join(app.profile, name)
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  }
  const notifications = { enabled: false, muted: ['icloud:me/home'], use24Hour: false }
  const menu = { hidden: ['icloud:me/home'], allDay: true, use24Hour: false, days: 7 }
  await page.evaluate(
    async (choices) => {
      const api = window.e2eCalendar
      await api.setNotifications({ enabled: true, muted: [], use24Hour: true })
      await api.setMenuBar({ hidden: [], allDay: false, use24Hour: true, days: 1 })
      await api.setNotifications(choices.notifications)
      await api.setMenuBar(choices.menu)
    },
    { notifications, menu },
  )
  await expect.poll(() => stored('notifications.json')).toEqual(notifications)
  await expect.poll(() => stored('menu-bar.json')).toEqual(menu)
})
