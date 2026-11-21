import { calendarRow, EMAIL, expect, signIn, test } from './app'
import type { MacData } from './fake-helper'

const mac: MacData = {
  status: 'granted',
  calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
  events: [],
  writes: [],
}

test.use({ macCalendar: mac })

test('orders the groups and the calendars of the sidebar by dragging, and keeps the order', async ({ page }) => {
  await signIn(page)
  const names = page.locator('#account-list [data-sidebar-name]')
  await expect(names).toHaveText([EMAIL, EMAIL, 'Team', 'iCloud', 'Home'])

  await calendarRow(page, 'Team').dragTo(calendarRow(page, EMAIL), { targetPosition: { x: 40, y: 3 } })
  await expect(names).toHaveText([EMAIL, 'Team', EMAIL, 'iCloud', 'Home'])

  // A whole group moves by its header; a calendar does not leave its group.
  const groups = page.locator('#account-list > li')
  await groups
    .nth(1)
    .locator('[data-group-header]')
    .dragTo(groups.nth(0).locator('[data-group-header]'), {
      targetPosition: { x: 40, y: 3 },
    })
  await expect(names).toHaveText(['iCloud', 'Home', EMAIL, 'Team', EMAIL])
  await calendarRow(page, 'Home').dragTo(calendarRow(page, 'Team'))
  await expect(names).toHaveText(['iCloud', 'Home', EMAIL, 'Team', EMAIL])

  await page.reload()
  await expect(names).toHaveText(['iCloud', 'Home', EMAIL, 'Team', EMAIL])
})
