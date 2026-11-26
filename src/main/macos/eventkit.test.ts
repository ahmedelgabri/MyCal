import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { helperFields, makeEventKit, normalizeMacEvent, runHelper, type HelperEvent, type Locator } from './eventkit'

describe('Mac event normalization', () => {
  beforeAll(() => {
    // All-day dates depend on the local time zone, like EventKit itself.
    process.env['TZ'] = 'Europe/Amsterdam'
  })

  const timed: HelperEvent = {
    id: 'e1@1795010400',
    calendarId: 'CAL-1',
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
    location: '',
  }

  it('tags events with the Mac calendar as source', () => {
    expect(normalizeMacEvent(timed)).toEqual({
      id: 'e1@1795010400',
      sourceId: 'mac:CAL-1',
      title: 'Haircut',
      start: '2026-11-18T13:00:00.000Z',
      end: '2026-11-18T13:45:00.000Z',
      allDay: false,
      busy: true,
      recurring: false,
      editable: true,
      location: undefined,
      description: undefined,
      url: undefined,
    })
  })

  it('turns an all-day event ending at 23:59:59 into an exclusive end date', () => {
    // 2026-11-20 00:00 to 23:59:59 in Amsterdam, written in UTC.
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T22:59:59Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true })
  })

  it('turns an all-day event ending at the next midnight into the same exclusive end date', () => {
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T23:00:00Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21' })
  })

  it('names untitled events', () => {
    expect(normalizeMacEvent({ ...timed, title: '' }).title).toBe('(no title)')
  })
})

describe('helper fields', () => {
  const fields = {
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    description: 'Short',
  }

  it('sends notes for new events', () => {
    expect(helperFields(fields).notes).toBe('Short')
  })

  it('leaves notes out when they did not change, so rich notes in Calendar survive', () => {
    expect(helperFields(fields, fields)).not.toHaveProperty('notes', expect.anything())
    expect(helperFields({ ...fields, description: 'Longer' }, fields).notes).toBe('Longer')
  })
})

/** A Mac whose place MyCal may not know. */
const NO_PLACE: Locator = {
  status: Effect.succeed('denied'),
  locate: () => Effect.die('not asked'),
  places: () => Effect.succeed([]),
}

/** Runs `use` with a helper made from `helper`, which lives as long as `use` runs. Its limits are short, for tests. */
const withKit = async <A, E>(
  helper: string,
  use: (kit: Effect.Success<ReturnType<typeof makeEventKit>>) => Effect.Effect<A, E>,
  limits: {
    timeoutMs?: number
    placeTimeoutMs?: number
    restart?: { minUptimeMs: number; delayMs: number }
    locator?: Locator
  } = {},
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        makeEventKit(helper, limits.locator ?? NO_PLACE, limits.restart, limits.timeoutMs, limits.placeTimeoutMs),
        use,
      ),
    ),
  )

describe('runHelper', () => {
  it('does not crash when the helper exits before reading its input', async () => {
    // `true` ignores stdin and exits at once, so writing a large input hits a closed pipe (EPIPE).
    await expect(Effect.runPromise(runHelper('/usr/bin/true', [], 'x'.repeat(4 * 1024 * 1024)))).resolves.toBe('')
  })
})

describe('asking for access', () => {
  it.runIf(process.platform === 'darwin')(
    'waits for the answer to the macOS question, however long it takes',
    async () => {
      const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-ask-'))
      const helper = path.join(folder, 'helper.sh')
      // A helper whose question takes longer to answer than MyCal waits for any other command.
      writeFileSync(
        helper,
        `#!/bin/sh
case "$1" in
  request-access|contacts-request) sleep 0.4; echo '{"status":"granted"}';;
  status) echo '{"status":"granted"}';;
  calendars) echo '[]';;
esac
`,
      )
      chmodSync(helper, 0o755)
      const answers = withKit(helper, (kit) => Effect.all([kit.requestAccess(), kit.contactsAccess(true)]), {
        timeoutMs: 100,
      })

      await expect(answers).resolves.toEqual([{ access: 'granted', calendars: [] }, 'granted'])
      rmSync(folder, { recursive: true })
    },
  )

  it.runIf(process.platform === 'darwin')(
    'stops waiting for the place when macOS does not answer, as with MyCal off in Location Services',
    async () => {
      const silent: Locator = {
        status: Effect.succeed('notDetermined'),
        locate: () => Effect.never,
        places: () => Effect.never,
      }
      const place = withKit('/usr/bin/true', (kit) => kit.place(true), { placeTimeoutMs: 300, locator: silent })

      await expect(place).rejects.toThrow(/location/u)
      // A map search that takes too long only costs its suggestions.
      await expect(
        withKit('/usr/bin/true', (kit) => kit.searchMapPlaces('Keizersgracht'), {
          placeTimeoutMs: 300,
          locator: silent,
        }),
      ).resolves.toEqual([])
    },
  )
})

describe('watch', () => {
  // The helper only runs on macOS; elsewhere MyCal does not watch.
  it.runIf(process.platform === 'darwin')('starts the watcher again when it stops after running a while', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-watch-'))
    const starts = path.join(folder, 'starts')
    const helper = path.join(folder, 'helper.sh')
    // A helper that reports one change, runs for a moment and dies.
    writeFileSync(helper, `#!/bin/sh\necho start >> "${starts}"\necho changed\nsleep 0.05\n`)
    chmodSync(helper, 0o755)
    const onChange = vi.fn<() => void>()

    await withKit(
      helper,
      (kit) =>
        kit.watch(onChange).pipe(
          Effect.andThen(
            Effect.promise(async () =>
              vi.waitFor(() => {
                expect(readFileSync(starts, 'utf8').trim().split('\n').length).toBeGreaterThanOrEqual(3)
              }),
            ),
          ),
        ),
      { restart: { minUptimeMs: 20, delayMs: 10 } },
    )
    rmSync(folder, { recursive: true })
  })

  it.runIf(process.platform === 'darwin')('ends the watcher with the scope the helper was made in', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-watch-'))
    const pidFile = path.join(folder, 'pid')
    const helper = path.join(folder, 'helper.sh')
    // A watcher that runs until it is ended, as the real one does while MyCal runs.
    writeFileSync(helper, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`)
    chmodSync(helper, 0o755)

    await withKit(helper, (kit) =>
      kit.watch(vi.fn<() => void>()).pipe(
        Effect.andThen(
          Effect.promise(async () =>
            vi.waitFor(() => {
              expect(existsSync(pidFile)).toBe(true)
            }),
          ),
        ),
      ),
    )
    const pid = Number(readFileSync(pidFile, 'utf8'))

    await vi.waitFor(() => {
      expect(() => process.kill(pid, 0)).toThrow('ESRCH')
    })
    rmSync(folder, { recursive: true })
  })
})
