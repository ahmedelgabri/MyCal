import { chooseFromMenu, expect, signIn, test, calendarEvents } from './app'

test('a duplicate keeps the guests and asks whether to email them', async ({ page, google }) => {
  google.calendars[0]?.events
    .filter((e) => e.id === 'standup')
    .map((e) => Object.assign(e, { attendees: [{ email: 'ada@example.com' }] }))
  await signIn(page)
  await calendarEvents(page, 'Standup').click({ button: 'right' })
  await chooseFromMenu(page, ['Duplicate'])
  await page
    .getByRole('dialog', { name: 'Email an invitation to the guests?' })
    .getByRole('button', { name: 'Don’t send' })
    .click()

  await expect
    .poll(() => google.calendars[0]?.events.filter((e) => e.summary === 'Standup').map((e) => e['attendees']))
    .toEqual([[{ email: 'ada@example.com' }], [{ email: 'ada@example.com' }]])
  expect(google.writes.map((write) => `${write.method} ${write.sendUpdates}`)).toEqual(['POST none'])
})
