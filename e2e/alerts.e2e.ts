import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from './app'

test('alert and menu bar choices survive rapid changes for starts without a window', async ({ app, page }) => {
  const stored = (name: string): unknown => {
    const file = path.join(app.profile, name)
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  }
  const notifications = { enabled: false, muted: ['mac:home'], use24Hour: false }
  const menu = { hidden: ['mac:home'], allDay: true, use24Hour: false, days: 7 }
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
