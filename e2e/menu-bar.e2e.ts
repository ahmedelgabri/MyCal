import { clickMenuItem, desktop, eventDetails, eventSoon, expect, pickInMenuBar, settingsAt, signIn, test } from './app'

test('shows the next event in the menu bar, opens one from its menu, and leaves out hidden calendars', async ({
  app,
  page,
  google,
}) => {
  google.calendars[0]?.events.push(eventSoon('review', 'Review', 2))
  await signIn(page)

  await expect.poll(async () => (await desktop(app)).menuBar.title).toMatch(/^Review in [12] min$/u)
  // The events every test has are listed too while they have not ended.
  const { items } = (await desktop(app)).menuBar
  expect(items).toContainEqual(expect.stringMatching(/^\d{1,2}:\d\d Review$/u))

  await pickInMenuBar(
    app,
    items.findIndex((label) => label.endsWith(' Review')),
  )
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

test('lists the days Settings asks for, each under a heading', async ({ app, page, google }) => {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(10, 0, 0, 0)
  google.calendars[0]?.events.push({
    id: 'swim',
    summary: 'Swim',
    start: { dateTime: tomorrow.toISOString() },
    end: { dateTime: new Date(tomorrow.getTime() + 60 * 60_000).toISOString() },
  })
  await signIn(page)
  await expect.poll(async () => (await desktop(app)).menuBar.items).not.toContain('10:00 Swim')

  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  await settings.getByRole('combobox', { name: 'Days in the menu' }).click()
  await page.getByRole('option', { name: '3 days', exact: true }).click()
  await expect
    .poll(async () => (await desktop(app)).menuBar.items)
    .toEqual(expect.arrayContaining(['# Tomorrow', '10:00 Swim']))
  const { items } = (await desktop(app)).menuBar
  expect(items.indexOf('# Tomorrow')).toBeLessThan(items.indexOf('10:00 Swim'))
})
