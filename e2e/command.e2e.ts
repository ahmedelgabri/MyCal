import { execFile } from 'node:child_process'
import { lstat, mkdir, readlink, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import type { ElectronApplication } from '@playwright/test'

import { clickMenuItem, eventDetails, eventSoon, expect, settingsAt, signIn, test } from './app'

const COMMAND = path.join(import.meta.dirname, '..', 'out', 'cli', 'mycal.mjs')
/** The script that Settings links; a test run links the repository's own, in folders of its profile. */
const SCRIPT = path.join(import.meta.dirname, '..', 'resources', 'cli', 'mycal')

const profileOf = async (app: ElectronApplication): Promise<string> =>
  app.evaluate(({ app: electron }) => electron.getPath('userData'))

/** The socket of this run's MyCal, in its own profile. */
const socketOf = async (app: ElectronApplication): Promise<string> => path.join(await profileOf(app), 'mycal.sock')

interface Printed {
  stdout: string
  stderr: string
  code: number
}

/**
 * Runs `mycal` as a shell would, against this run's MyCal; what it printed and its exit code. `app` is
 * the MyCal.app the command is in; without it, the command can start no MyCal.
 */
async function mycalIn(app: string | undefined, socket: string, ...args: string[]): Promise<Printed> {
  const env: NodeJS.ProcessEnv = { ...process.env, MYCAL_SOCKET: socket, MYCAL_APP: app }
  if (app === undefined) delete env['MYCAL_APP']
  return new Promise((resolve) => {
    execFile(process.execPath, [COMMAND, ...args], { env }, (error, stdout, stderr) => {
      resolve({ stdout, stderr, code: error ? Number(error.code ?? 1) : 0 })
    })
  })
}

// This run's MyCal is started by the test, never by the command.
const mycal = async (socket: string, ...args: string[]): Promise<Printed> => mycalIn(undefined, socket, ...args)

test('lists the events for scripts and people, names the next one, and opens an event', async ({
  app,
  page,
  google,
}) => {
  google.calendars[0]?.events.push(eventSoon('review', 'Review of the quarterly roadmap', 2, { location: 'Room 4' }))
  await signIn(page)
  const socket = await socketOf(app)

  await expect
    .poll(async () => (await mycal(socket, 'next')).stdout)
    .toMatch(/^e2e@example\.com {2}\d\d:\d\d–\d\d:\d\d {2}in [12] min {2}Review of the quarterly roadmap {2}Room 4\n$/u)
  const { stdout } = await mycal(socket, 'events', '--json')
  const { version, events } = JSON.parse(stdout) as { version: number; events: Record<string, unknown>[] }
  expect(version).toBe(1)
  const review = events.find((event) => event['id'] === 'review')
  expect(review).toMatchObject({
    allDay: false,
    calendar: 'e2e@example.com',
    color: expect.stringMatching(/^#[0-9a-f]{6}$/iu),
    location: 'Room 4',
    link: expect.stringMatching(/^mycal:\/\/event\?/u),
    start: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/u),
  })
  // Printed for a script, the table has no colors.
  expect((await mycal(socket, 'events')).stdout).toMatch(
    /^e2e@example\.com {2}\d\d:\d\d–\d\d:\d\d {2}Review of the quarterly roadmap {2}Room 4$/mu,
  )

  // Only the calendars a script names: Team has no events, and an unknown calendar is an error.
  const listedCalendars = JSON.parse((await mycal(socket, 'calendars', '--json')).stdout) as {
    calendars: { sourceId: string }[]
  }
  expect((await mycal(socket, 'calendars')).stdout.split('\n')).toContainEqual(
    expect.stringMatching(/^Team +e2e@example\.com +\S+$/u),
  )
  const team = String(listedCalendars.calendars.find((calendar) => calendar.sourceId.endsWith('/team'))?.sourceId)
  // The guide for an agent names each field the command prints: one that is new or renamed must get its row.
  const guide = (await mycal(socket, 'skill', 'show')).stdout
  expect(guide).toContain(`"version": ${version}`)
  const fields = [...events, ...listedCalendars.calendars].flatMap((printed) => Object.keys(printed))
  expect(fields.length).toBeGreaterThan(10)
  for (const field of new Set(fields)) expect(guide, field).toContain(`\`${field}\``)
  expect(JSON.parse((await mycal(socket, 'events', '--json', '--calendar', team)).stdout)).toMatchObject({ events: [] })
  expect((await mycal(socket, 'next', '--calendar', team)).stdout).toBe('')
  expect(await mycal(socket, 'next', '--calendar', 'none')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('No calendar has the ID none'),
  })

  await expect.poll(async () => (await mycal(socket, 'open', String(review?.['link']))).code).toBe(0)
  await expect(eventDetails(page).getByRole('heading', { name: 'Review of the quarterly roadmap' })).toBeVisible()
})

test('says what is wrong, with an exit code a script can read, and its version', async ({ app }) => {
  const socket = await socketOf(app)
  const bundle = test.info().outputPath('MyCal.app')
  await mkdir(path.join(bundle, 'Contents'), { recursive: true })
  await writeFile(
    path.join(bundle, 'Contents', 'Info.plist'),
    '<plist><dict><key>CFBundleShortVersionString</key>\n<string>0.3.0-412.g1a2b3c4</string></dict></plist>',
  )
  expect((await mycalIn(bundle, socket, '--version')).stdout).toBe('mycal 0.3.0-412.g1a2b3c4\n')
  expect(await mycal(socket, 'events', '--from', 'someday')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('--from and --to take a date'),
  })
  expect(await mycal(socket, 'open', 'https://example.com')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('no link to an event'),
  })
  expect(await mycal(socket, 'skill')).toMatchObject({ code: 1, stderr: expect.stringContaining('skill takes') })
  await app.close()
  expect(await mycal(socket, 'next')).toMatchObject({ code: 2, stderr: expect.stringContaining('not running') })
  // The guide for an agent is in the command itself: it needs no MyCal.
  const guide = await mycal(socket, 'skill', 'show')
  expect(guide.code).toBe(0)
  expect(guide.stdout).toMatch(/^---\nname: mycal\ndescription: .+\n---\n/u)
  for (const part of ['mycal events --json', 'Google Calendar API', 'App-Specific Passwords']) {
    expect(guide.stdout).toContain(part)
  }
})

test('installs the command from Settings and removes it again, after the password', async ({ app, page }) => {
  const link = path.join(await profileOf(app), 'usr-local-bin', 'mycal')
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  await expect(settings).toContainText('macOS asks for your password to put it in')

  await settings.getByRole('button', { name: 'Install…' }).click()
  await expect(settings).toContainText(`Installed in ${path.dirname(link)}.`)
  expect(await readlink(link)).toBe(SCRIPT)

  await settings.getByRole('button', { name: 'Remove…' }).click()
  await expect(settings.getByRole('button', { name: 'Install…' })).toBeVisible()
  await expect(lstat(link)).rejects.toThrow()
})

test('says when Homebrew installed the command, and offers no button', async ({ app, page }) => {
  const brew = path.join(await profileOf(app), 'homebrew-bin')
  await mkdir(brew, { recursive: true })
  await symlink(SCRIPT, path.join(brew, 'mycal'))
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'General')
  await expect(settings).toContainText('Homebrew installed it with MyCal.')
  await expect(settings.getByRole('button', { name: /^(?:Install|Remove)…$/u })).toHaveCount(0)
})
