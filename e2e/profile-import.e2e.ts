import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { calendarEvents, EMAIL, expect, installE2eCalendar, launchElectron, onTauri, signIn, test, today } from './app'
import { launchWebKit } from './webkit'

const read = (folder: string, name: string): string => readFileSync(path.join(folder, name), 'utf8')

const settingsOnDisk = (profile: string): boolean => {
  const folder = path.join(profile, 'Local Storage', 'leveldb')
  return readdirSync(folder).some((name) => name.endsWith('.log') && read(folder, name).includes('menuBarDays'))
}

test('the first start copies everything from a running Electron app, which keeps its unsent edit', async ({
  google,
  testEnv,
}) => {
  test.skip(!onTauri, 'Only the Tauri app copies a profile')
  const folder = await mkdtemp(path.join(os.tmpdir(), 'mycal-e2e-import-'))
  const [source, target] = [path.join(folder, 'electron'), path.join(folder, 'tauri')]
  const old = await launchElectron(source, testEnv(source))
  try {
    const page = await old.firstWindow()
    await page.evaluate(installE2eCalendar)
    await page.evaluate(() => {
      localStorage.setItem('welcome-seen', 'yes')
      localStorage.setItem('settings', JSON.stringify({ openAtLogin: true, menuBarDays: 7 }))
    })
    await page.reload()
    await page.evaluate(installE2eCalendar)
    await signIn(page)
    await expect(calendarEvents(page, 'Standup')).toBeVisible()
    google.offline = true
    await page.evaluate(async (input) => window.e2eCalendar.createEvent(input.source, input.fields), {
      source: `google:${EMAIL}/${EMAIL}`,
      fields: { title: 'Unsent', start: today(14), end: today(15), allDay: false, busy: true },
    })

    if (!('evaluate' in old)) throw new Error('Expected Electron')
    // Chromium writes the window's settings to the disk some seconds later.
    await old.evaluate(({ session }) => {
      session.defaultSession.flushStorageData()
    })
    await expect.poll(() => settingsOnDisk(source)).toBe(true)

    // Google cannot answer, so what the new app shows can only come from the copy.
    const app = await launchWebKit(target, { ...testEnv(target), MYCAL_E2E_IMPORT: source })
    try {
      // The database arrives last, when the copy is complete.
      await expect.poll(() => existsSync(path.join(target, 'events.db'))).toBe(true)
      const preferences = JSON.parse(read(target, 'window-import.json')) as Record<string, string>
      // The app itself does this in its own web view, which Playwright cannot drive.
      await app.context().addInitScript((values) => {
        for (const [name, value] of Object.entries(values)) localStorage.setItem(name, value)
      }, preferences)
      const copy = await app.firstWindow()
      await copy.evaluate(installE2eCalendar)
      const { accounts } = await copy.evaluate(async () => window.e2eCalendar.listAccounts(true))
      expect(accounts.map((account) => account.email)).toEqual([EMAIL])
      await expect(calendarEvents(copy, 'Standup')).toBeVisible()
      await expect(calendarEvents(copy, 'Unsent')).toHaveCount(0)
      expect(JSON.parse(read(target, 'menu-bar.json'))).toMatchObject({ days: 7 })
      expect(JSON.parse(preferences['settings'] ?? '')).toMatchObject({ menuBarDays: 7 })
      expect(preferences['settings']).not.toContain('openAtLogin')

      // Both apps are open. The edit goes out once, from the app that has it, and reaches the other.
      google.offline = false
      await page.evaluate(async () => window.e2eCalendar.refresh())
      await expect.poll(() => google.writes.map((write) => write.method)).toEqual(['POST'])
      await copy.evaluate(async () => window.e2eCalendar.refresh())
      await expect(calendarEvents(copy, 'Unsent')).toBeVisible()
      expect(google.writes).toHaveLength(1)
    } finally {
      await app.close()
    }
  } finally {
    await old.close()
    await rm(folder, { recursive: true, force: true })
  }
})
