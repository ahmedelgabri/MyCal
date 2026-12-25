import { execFile, execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { calendarEvents, day, expect, onTauri, signIn, test } from './app'
import { tauriCli } from './tauri-path'

const name = onTauri ? 'mycal-tauri' : 'mycal'
const executable = onTauri ? tauriCli : process.execPath
const prefix = onTauri ? [] : ['out/cli/mycal.mjs']

function commandEnv(profile: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MYCAL_E2E: '1',
    MYCAL_SOCKET: path.join(profile, 'mycal.sock'),
    MYCAL_E2E_USER_DATA: profile,
  }
  delete env['MYCAL_APP']
  return env
}

test('the command uses its own socket and rejects links to the other app', async ({ app, page }) => {
  const other = onTauri ? 'mycal' : 'mycal-tauri'
  const env = commandEnv(app.profile)
  const run = (...args: string[]): SpawnSyncReturns<string> =>
    spawnSync(executable, [...prefix, ...args], { env, encoding: 'utf8', timeout: 5000 })
  const read = (...args: string[]): string => {
    const result = run(...args)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    return result.stdout
  }
  expect(read('--version')).toContain(name + ' ')
  expect(read('-h', '-v')).toBe(read('--version'))
  expect(read('--help')).toContain(name + '://event')
  expect(read()).toBe(read('-h'))
  expect(read('skill', 'show')).toContain(name + ' events')
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  expect(read('calendars', '--json')).toContain('"version": 2')
  expect(read('next', '--json')).toContain('"next":')
  const rows = JSON.parse(read('events', '--json')) as { events: { title: string; link: string; calendarId: string }[] }
  const event = rows.events.find((item) => item.title === 'Standup')
  if (event === undefined || !event.link.startsWith(name + '://event?')) throw new Error('Missing local event link')
  const { calendarId, link } = event
  const source = new URL(link).searchParams.get('source')
  if (source === null || source === '') throw new Error('Missing source in event link')
  expect(calendarId).toMatch(/^[a-f0-9]{10}$/u)
  await expect.poll(() => read('calendars')).toContain(calendarId)
  expect(read('events', '--calendar', source, '--calendar', calendarId)).toContain('09:30–10:00  Standup')
  expect(read('events', '--calendar', calendarId, '--skip-calendar', source)).toBe('No events\n')
  expect(read('events', '--from', `${day(0)}T10:00`, '--to', `${day(0)}T12:00`)).toBe('No events\n')
  expect(read('events', '--from', 'tomorrow', '--from', 'today', '--to', 'today')).toContain('Standup')
  for (const [option, value, message] of [
    ['--calendar', 'missing', 'No calendar has the ID missing.'],
    ['--skip-calendar', 'missing', 'No calendar has the ID missing.'],
    ['--timeout', '0', '--timeout takes a number of seconds.'],
    ['--from', 'invalid', '--from and --to take a date'],
    ['--to', '2000-01-01', 'The range is not two times'],
  ] as const) {
    const result = run('events', '--json', option, value)
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(message)
  }
  const refused = run('open', link.replace(name + '://', other + '://'))
  expect(refused.status).toBe(1)
  expect(refused.stdout).toBe('')
  expect(refused.stderr).toContain('This is no link to an event in MyCal.')
  expect(read('open', link)).toBe('')
  await expect(page.getByRole('dialog')).toContainText('Standup')
})

test('concurrent commands recover after a restart with a stale socket', async ({ app, page, launchApp }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await app.close()
  const socket = path.join(app.profile, name + '.sock')
  // An orderly Electron exit removes the socket. Leave one behind as a crash would.
  if (!existsSync(socket)) {
    execFileSync(process.execPath, [
      '-e',
      "require('node:net').createServer().listen(process.argv[1], () => process.exit())",
      socket,
    ])
  }
  expect(lstatSync(socket).isSocket()).toBe(true)
  const env = commandEnv(app.profile)
  const args = [...prefix, 'events', '--json']
  const missing = spawnSync(executable, args, { env, encoding: 'utf8', timeout: 5000 })
  expect(missing.status).toBe(2)
  expect(missing.stdout).toBe('')
  expect(missing.stderr).toContain('not running')

  const restarted = await launchApp()
  try {
    await expect(calendarEvents(await restarted.firstWindow(), 'Standup')).toBeVisible()
    // oxlint-disable-next-line typescript/strict-void-return -- Node exposes a custom Promise overload for execFile.
    const query = promisify(execFile)
    const run = async (): Promise<{ stdout: string; stderr: string }> => query(executable, args, { env, timeout: 5000 })
    for (const result of await Promise.all([run(), run()])) {
      expect(result.stderr).toBe('')
      expect(result.stdout).toContain(name + '://event')
    }
  } finally {
    await restarted.close()
  }
})
