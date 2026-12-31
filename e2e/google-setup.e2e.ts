import { readFileSync } from 'node:fs'

import type { Locator, Page } from '@playwright/test'

import type { Contact } from '../src/shared/types'
import { EMAIL, expect, onTauri, openNewEvent, profileSql, signIn, test, today } from './app'
import type { MacData } from './fake-helper'

const welcomeOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Welcome to MyCal' })

test('one Google sign-in enables guest and Workspace room suggestions', async ({ google, page }) => {
  google.contacts.push({ name: 'Jo Park', email: 'jo@example.com' })
  google.rooms = [{ resourceName: 'Library', resourceEmail: 'library@resource.calendar.google.com' }]
  await signIn(page)
  const scopes = [
    'calendar',
    'contacts.readonly',
    'contacts.other.readonly',
    'directory.readonly',
    'admin.directory.resource.calendar.readonly',
  ]
  expect(google.scopes).toEqual(
    expect.arrayContaining(scopes.map((scope) => `https://www.googleapis.com/auth/${scope}`)),
  )

  const form = await openNewEvent(page)
  await form.getByLabel('Add a guest').fill('park')
  await expect(form.getByRole('option', { name: /Jo Park/u })).toBeVisible()
  await form.getByLabel('Location', { exact: true }).fill('lib')
  await expect(form.getByRole('option', { name: /Book Library/u })).toBeVisible()
})

test('refreshes contacts a day after the last successful fetch', async ({ app, google, page }) => {
  test.skip(!onTauri, 'The Electron app looks once an hour, and a test cannot wait for that')
  google.contacts.push({ name: 'Jo Park', email: 'jo@example.com' })
  await signIn(page)
  google.contacts.splice(0, 1, { name: 'Sam Park', email: 'sam@example.com' })
  profileSql(app, 'UPDATE contact_access SET fetched_at = fetched_at - 86400000')
  await expect
    .poll(async () => page.evaluate(async () => window.e2eCalendar.searchContacts('park')))
    .toEqual(google.contacts)
})

test('stops returning cached events after Google removes a calendar', async ({ google, page }) => {
  await signIn(page)
  const titles = async (): Promise<string[]> =>
    page.evaluate(
      async ({ start, end }) => {
        const { events } = await window.e2eCalendar.events(start, end)
        return events.map((event) => event.title)
      },
      { start: today(0), end: today(23, 59) },
    )
  expect(await titles()).toContain('Standup')
  google.calendars.shift()
  await page.evaluate(async () => window.e2eCalendar.listAccounts())
  expect(await titles()).not.toContain('Standup')
})

test('a failed token refresh during contact loading does not count as a successful reconnect', async ({
  google,
  page,
}) => {
  google.contacts.push({ name: 'Jo Park', email: 'jo@example.com' })
  await signIn(page)
  google.expiredGrant = true
  await expect(
    page.evaluate(async (email) => window.e2eCalendar.reconnectAccount(`google:${email}`), EMAIL),
  ).rejects.toThrow('Sign in again')
  expect(await page.evaluate(async () => window.e2eCalendar.searchContacts('park'))).toEqual(google.contacts)
})

test('declining contacts on a later sign-in removes cached suggestions for that account', async ({ google, page }) => {
  google.contacts.push({ name: 'Jo Park', email: 'jo@example.com' })
  await signIn(page)
  const search = async (): Promise<Contact[]> => page.evaluate(async () => window.e2eCalendar.searchContacts('park'))
  expect(await search()).toEqual(google.contacts)
  google.withheld = ['https://www.googleapis.com/auth/contacts.readonly']
  await page.evaluate(async (email) => window.e2eCalendar.reconnectAccount(`google:${email}`), EMAIL)
  expect(await search()).toEqual([])
})

test.describe('a new user, in a build without a Google client', () => {
  test.use({ hasGoogleClient: false, welcome: true })

  test('picks Google: the project, its two values, the sign-in, the calendars, and the two last steps', async ({
    page,
    macFile,
  }) => {
    const welcome = welcomeOf(page)
    const requests = (): number => {
      const mac = JSON.parse(readFileSync(macFile, 'utf8')) as MacData
      return mac.writes.filter((write) => write.command === 'contacts-request').length
    }
    await expect.poll(requests).toBe(1)
    await expect(welcome.getByRole('button', { name: /Calendars on this Mac/u })).toHaveCount(0)
    await welcome.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
    await expect(welcome).toContainText('First, a Google Cloud project')
    await welcome.getByRole('button', { name: 'I have a client ID' }).click()
    await welcome.getByRole('button', { name: 'Save and sign in' }).click()
    await expect(welcome).toContainText('Enter both the client ID and the secret.')

    await welcome.getByLabel('Client ID').fill('my-own-client')
    await welcome.getByLabel('Client secret').fill('my-own-secret')
    await welcome.getByRole('button', { name: 'Save and sign in' }).click()

    // Signed in: the account's calendars, all to be shown. One is left out here.
    await expect(welcome).toContainText('Which ones do you want to see?')
    await expect(welcome.getByRole('group', { name: EMAIL })).toBeVisible()
    await welcome.getByText('Team', { exact: true }).click()
    await expect(welcome.getByRole('checkbox', { name: 'Team' })).not.toBeChecked()
    await welcome.getByRole('button', { name: /^Show \d+ calendars?$/u }).click()

    // The look: it changes behind the dialog at once, and stays.
    await expect(welcome).toContainText('Pick a look')
    await welcome.getByRole('radio', { name: 'Dial' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dial')
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await expect(welcome).toContainText('A few things, while you are here')
    await welcome.getByRole('radio', { name: 'Sunday' }).click()
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await expect(welcome).toContainText('Four things worth knowing')
    await welcome.getByRole('button', { name: 'Open my calendar' }).click()
    await expect(welcome).toBeHidden()

    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(page.locator('[data-source-id$="/team"]').getByRole('checkbox')).not.toBeChecked()
    await expect(page.locator('[data-weekday]').first()).toHaveText('S')

    // The next start asks nothing.
    await page.reload()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(requests()).toBe(1)
  })
})
