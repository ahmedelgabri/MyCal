import { expect, test, today } from './app'

const stamp = (iso: string): string => iso.replaceAll(/[-:]|\.\d{3}/gu, '')

/** A feed with one event today, as a calendar app publishes it. */
const feed = (summary: string): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Work calendar',
    'BEGIN:VEVENT',
    'UID:review@example.com',
    `SUMMARY:${summary}`,
    `DTSTART:${stamp(today(15))}`,
    `DTEND:${stamp(today(16))}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

test('subscribes to a calendar by its link, shows it read-only, follows it and removes it', async ({
  page,
  google,
}) => {
  google.feeds['work.ics'] = feed('Design review')

  await page.locator('#add-account').click()
  await page.getByRole('menuitem', { name: 'Calendar from a link…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a calendar from a link' })
  await dialog.getByLabel('Link').fill(`${google.url}/feeds/work.ics`)
  await dialog.getByRole('button', { name: 'Add' }).click()

  // Named after the feed's own name, with the host its link points to.
  const section = page.locator('#feed-section')
  await expect(section).toContainText('Work calendar')
  await expect(section).toContainText('127.0.0.1')
  const event = page.locator('.ev-title', { hasText: 'Design review' })
  await expect(event).toBeVisible()

  // MyCal cannot change a feed.
  await event.click()
  await expect(page.locator('.popover-title')).toHaveText('Design review')
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The owner renames the event; MyCal fetches the feed again by itself.
  google.feeds['work.ics'] = feed('Design review (room 2)')
  await expect(page.locator('.ev-title', { hasText: 'Design review (room 2)' })).toBeVisible()

  // The link stops working: the events stay, and the sidebar says why.
  delete google.feeds['work.ics']
  await expect(section.getByRole('img', { name: 'The link answered 404.' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Design review (room 2)' })).toBeVisible()

  // The button shows when the pointer is over the calendar's heading.
  await section.locator('.account-header').hover()
  await section.getByRole('button', { name: 'Remove Work calendar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(section).toHaveCount(0)
  await expect(page.locator('.ev-title', { hasText: 'Design review' })).toHaveCount(0)
})

test('refuses a link that gives no calendar, and plain http', async ({ page, google }) => {
  google.feeds['page.html'] = '<html>Sign in</html>'
  const add = async (link: string): Promise<void> => {
    await page.locator('#add-account').click()
    await page.getByRole('menuitem', { name: 'Calendar from a link…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a calendar from a link' })
    await dialog.getByLabel('Link').fill(link)
    await dialog.getByRole('button', { name: 'Add' }).click()
  }
  await add(`${google.url}/feeds/page.html`)
  await expect(page.locator('#toast')).toContainText('The link does not give a calendar.')
  await expect(page.locator('#feed-section')).toHaveCount(0)

  await add('http://example.com/calendar.ics')
  await expect(page.locator('#toast')).toContainText('MyCal only reads calendars from https links.')
})
