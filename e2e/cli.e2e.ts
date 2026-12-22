import { execFile, execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { calendarEvents, expect, nextChannel, probeChannel, signIn, test } from './app'
import { tauriCli } from './tauri-path'

const name = nextChannel ? 'mycal-next' : 'mycal'
const executable = nextChannel ? tauriCli : process.execPath
const prefix = nextChannel ? [] : ['out/cli/mycal.mjs']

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
  // Probe from a different process than the desktop, while the window is hidden.
  expect(probeChannel(app.profile, !nextChannel)).toContain('Quit MyCal Completely')
  expect(probeChannel(app.profile, nextChannel)).toBe('')
  const other = nextChannel ? 'mycal' : 'mycal-next'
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
  expect(read('--help')).toContain(name + '://event')
  expect(read('skill', 'show')).toContain(name + ' events')
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  expect(read('calendars', '--json')).toContain('"version": 2')
  expect(read('next', '--json')).toContain('"next":')
  const rows = JSON.parse(read('events', '--json')) as { events: { title: string; link: string }[] }
  const link = rows.events.find((event) => event.title === 'Standup')?.link
  if (link?.startsWith(name + '://event?') !== true) throw new Error('Missing local event link')
  const refused = run('open', link.replace(name + '://', other + '://'))
  expect(refused.status).toBe(1)
  expect(refused.stdout).toBe('')
  expect(refused.stderr).toContain(name + '://event')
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
  expect(missing.status).toBeGreaterThan(0)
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
