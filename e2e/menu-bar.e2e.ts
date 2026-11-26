import { desktop, eventDetails, expect, pickInMenuBar, signIn, test } from './app'

test('shows the next event in the menu bar, opens one from its menu, and leaves out hidden calendars', async ({
  app,
  page,
  google,
}) => {
  const start = Date.now() + 20 * 60_000
  test.skip(new Date(start).getDate() !== new Date().getDate(), 'The event would start tomorrow')
  google.calendars[0]?.events.push({
    id: 'review',
    summary: 'Review',
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
  })
  await signIn(page)

  await expect.poll(async () => (await desktop(app)).menuBar.title).toMatch(/^Review in (?:19|20) min$/u)
  expect((await desktop(app)).menuBar.items).toEqual([expect.stringMatching(/^\d{1,2}:\d\d Review$/u)])

  await pickInMenuBar(app, 0)
  await expect(eventDetails(page).getByRole('heading', { name: 'Review' })).toBeVisible()
  await page.keyboard.press('Escape')

  const own = page.locator('[data-source-id$="/e2e@example.com"]')
  await own.getByRole('checkbox').click()
  await expect.poll(async () => (await desktop(app)).menuBar.title).toBe('')
  await own.getByRole('checkbox').click()
  await expect.poll(async () => (await desktop(app)).menuBar.title).toMatch(/^Review in/u)

  await own.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Hide from menu bar' }).click()
  await expect.poll(async () => (await desktop(app)).menuBar).toEqual({ title: '', items: [] })
})
