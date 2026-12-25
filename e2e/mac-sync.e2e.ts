import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { Page } from '@playwright/test'

import type { EventFields } from '../src/shared/types'
import { calendarEvents, deleteEvent, EMAIL, expect, MAC_HOME, macEvent, signIn, today } from './app'
import type { MacData } from './fake-helper'
import type { FakeICloud } from './fake-icloud'
import { afterRestart, directSignIn, test } from './icloud'

async function syncICloud(page: Page): Promise<void> {
  await directSignIn(page)
  await page.evaluate(async () => {
    await window.e2eCalendar.listAccounts()
    await window.e2eCalendar.refresh()
  })
}

/** Hold a real refresh open until the unrelated write has reached its destination. */
async function duringReport(page: Page, dav: FakeICloud, run: () => Promise<void>): Promise<void> {
  const gate = dav.stallReports()
  try {
    const refresh = page.locator('#sync-status')
    await refresh.click()
    await gate.started
    await expect(refresh).toHaveAttribute('aria-busy', 'true')
    await run()
  } finally {
    gate.release()
  }
}

const occurrence = (hour: number): string => `clinic@${Date.parse(today(hour)) / 1000}`
const fields = (hour: number): EventFields => ({
  title: 'Clinic',
  start: today(hour),
  end: today(hour + 1),
  allDay: false,
  busy: true,
})

test.describe('calendars on this Mac', () => {
  const clinic = macEvent(occurrence(8), 'Clinic', 8, 9)
  test.use({ macCalendar: { ...MAC_HOME, events: [clinic, macEvent('walk', 'Walk', 15, 16)] } })

  test('a moved Mac event keeps its Google block across quit with an unrelated iCloud write pending', async ({
    app,
    page,
    google,
    dav,
    launchApp,
    pageErrors,
    macFile,
  }) => {
    await signIn(page)
    const key = { sourceId: 'mac:home', id: clinic.id }
    await page.evaluate(
      async (input) => window.e2eCalendar.blockEvent(input.key, input.previous, input.target, 'busy'),
      {
        key,
        previous: fields(8),
        target: `google:${EMAIL}/team`,
      },
    )
    await syncICloud(page)
    const cloud = await page.evaluate(async () => {
      const { accounts } = await window.e2eCalendar.listAccounts(true)
      const calendar = accounts.flatMap((account) => account.calendars).find((c) => c.title === 'Direct Personal')
      if (!calendar) throw new Error('Missing calendar')
      return calendar.id
    })
    const check = async (hour: number): Promise<void> => {
      const links: unknown = JSON.parse(await readFile(path.join(app.profile, 'blocks.json'), 'utf8'))
      expect(links).toMatchObject([{ source: { ...key, id: occurrence(hour) } }])
      expect(google.calendars.find((cal) => cal.id === 'team')?.events).toMatchObject([
        { start: { dateTime: today(hour) } },
      ])
    }
    await duringReport(page, dav, async () => {
      await page.evaluate(async ({ source, data }) => window.e2eCalendar.createEvent(source, data), {
        source: cloud,
        data: { ...fields(16), title: 'Unrelated' },
      })
      await page.evaluate(
        (change) => {
          void window.e2eCalendar.updateEvent(change)
        },
        {
          ...key,
          previous: fields(8),
          fields: fields(14),
          scope: 'this' as const,
        },
      )
      await expect
        .poll(async () => (JSON.parse(await readFile(macFile, 'utf8')) as MacData).events[0]?.id)
        .toBe(occurrence(14))
      await app.close()
    })
    await afterRestart(launchApp, pageErrors, async (reopened) => {
      await expect(calendarEvents(reopened, 'Clinic')).toBeVisible()
      await check(14)
      await reopened.evaluate(async (change) => window.e2eCalendar.updateEvent(change), {
        ...key,
        id: occurrence(14),
        previous: fields(14),
        fields: fields(17),
        scope: 'this' as const,
      })
      await check(17)
      await expect.poll(() => dav.writes.map((write) => write.method)).toEqual(['PUT'])
    })
  })

  test('quitting sends the Mac delete still waiting for Undo even when iCloud is not answering', async ({
    app,
    page,
    dav,
    macFile,
    launchApp,
    pageErrors,
  }) => {
    const helper = async (): Promise<MacData> => JSON.parse(await readFile(macFile, 'utf8')) as MacData
    await syncICloud(page)
    await deleteEvent(page, 'Clinic')
    await duringReport(page, dav, async () => {
      await expect(page.locator('#toast').getByRole('button', { name: 'Undo' })).toBeVisible()
      expect((await helper()).writes).toEqual([])
      await app.close()
      expect(await helper()).toMatchObject({
        events: [{ title: 'Walk' }],
        writes: [{ command: 'delete', request: { eventId: 'clinic', occurrenceStart: clinic.start, scope: 'this' } }],
      })
    })
    await afterRestart(launchApp, pageErrors, async (reopened) => {
      // A second event from the same helper proves the calendar has loaded.
      await expect(calendarEvents(reopened, 'Walk')).toBeVisible()
      await expect(calendarEvents(reopened, 'Clinic')).toHaveCount(0)
    })
    expect((await helper()).writes).toHaveLength(1)
  })
})

test('sends a Google write while an unrelated iCloud refresh is still waiting for a response', async ({
  page,
  dav,
  google,
}) => {
  await signIn(page)
  await syncICloud(page)
  await duringReport(page, dav, async () => {
    await page.evaluate(async (input) => window.e2eCalendar.createEvent(input.source, input.fields), {
      source: `google:${EMAIL}/${EMAIL}`,
      fields: { title: 'Rehearsal', start: today(14), end: today(15), allDay: false, busy: true },
    })
    await expect.poll(() => google.writes).toMatchObject([{ method: 'POST', body: { summary: 'Rehearsal' } }])
  })
  await expect(page.locator('#sync-status')).toHaveAttribute('aria-busy', 'false')
  const event = calendarEvents(page, 'Rehearsal')
  await expect(event).toHaveCount(1)
  await expect(event).not.toHaveClass(/is-saving/u)
  expect(google.writes).toHaveLength(1)
})
