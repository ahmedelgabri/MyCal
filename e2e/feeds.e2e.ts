import { addLink, chooseFromMenu, expect, test, today, calendarEvents, eventDetails } from './app'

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

  const flow = await addLink(page, `${google.url}/feeds/work.ics`)
  await flow.getByRole('button', { name: 'Add calendar' }).click()
  await expect(flow).toBeHidden()

  // Named after the feed's own name, with the host its link points to.
  const section = page.locator('#feed-section')
  await expect(section).toContainText('Work calendar')
  await expect(section).toContainText('127.0.0.1')
  const event = calendarEvents(page, 'Design review')
  await expect(event).toBeVisible()

  // MyCal cannot change a feed.
  await event.click()
  await expect(eventDetails(page).getByRole('heading')).toHaveText('Design review')
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The owner renames the event; MyCal fetches the feed again by itself.
  google.feeds['work.ics'] = feed('Design review (room 2)')
  await expect(calendarEvents(page, 'Design review (room 2)')).toBeVisible()

  // The link stops working: the events stay, and the sidebar says why.
  delete google.feeds['work.ics']
  await expect(section.getByRole('img', { name: 'The link answered 404.' })).toBeVisible()
  await expect(calendarEvents(page, 'Design review (room 2)')).toBeVisible()

  // The button shows when the pointer is over the calendar's heading.
  await section.locator('[data-group-header]').hover()
  await section.getByRole('button', { name: 'Remove Work calendar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(section).toHaveCount(0)
  await expect(calendarEvents(page, 'Design review')).toHaveCount(0)
})

test('refuses a link that gives no calendar, and plain http', async ({ page, google }) => {
  google.feeds['page.html'] = '<html>Sign in</html>'
  const flow = await addLink(page, `${google.url}/feeds/page.html`)
  await expect(flow).toContainText('The link does not give a calendar.')
  await flow.getByLabel('Link to the calendar').fill('http://example.com/calendar.ics')
  await flow.getByRole('button', { name: 'Check the link' }).click()
  await expect(flow).toContainText('MyCal only reads calendars from https links.')
  await flow.getByRole('button', { name: 'Back' }).click()
  await flow.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('#feed-section')).toHaveCount(0)
})

test('gives a calendar from a link a name of its own: when it is added, and later from the sidebar', async ({
  page,
  google,
}) => {
  google.feeds['work.ics'] = feed('Design review')
  const flow = await addLink(page, `${google.url}/feeds/work.ics`)
  // The link's own name is there to change.
  await expect(flow.getByLabel('Name in MyCal')).toHaveValue('Work calendar')
  await flow.getByLabel('Name in MyCal').fill('Office')
  await flow.getByRole('button', { name: 'Add calendar' }).click()
  const section = page.locator('#feed-section')
  await expect(section).toContainText('Office')
  await expect(page.locator('[data-dialog]')).toHaveCount(0)

  await section.locator('[data-source-id]').click({ button: 'right' })
  await chooseFromMenu(page, ['Rename…'])
  const rename = page.getByRole('dialog', { name: 'Rename calendar' })
  await rename.getByLabel('Name').fill('Studio')
  await rename.getByRole('button', { name: 'Save' }).click()
  await expect(section).toContainText('Studio')
  // The name is MyCal's own: it is still there after the link is read again at the next start.
  await page.reload()
  await expect(page.locator('#feed-section')).toContainText('Studio')
})
