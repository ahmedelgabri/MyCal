import { Deferred, Effect, Exit, SynchronizedRef } from 'effect'

import { DesktopFailed, type StoreFailed } from '../shared/errors'
import type { Update } from '../shared/types'
import { isNewer } from '../shared/versions'
import type { EventStore } from './store/event-store'

const RELEASES = 'https://github.com/ahmedelgabri/MyCal/releases'
export const UPDATE_FEED = `${RELEASES}/latest/download/releases.json`

const failed = (): DesktopFailed => new DesktopFailed({ message: 'MyCal could not download the update.' })

const AUTOMATIC_UPDATES = 'automatic-updates'

interface AutomaticUpdates {
  enabled: Effect.Effect<boolean>
  set: (enabled: boolean, source: 'startup' | 'user') => Effect.Effect<boolean, StoreFailed>
}

/** The menu bar can outlive every window. Until the first window shares its preference, do not check. */
export const makeAutomaticUpdates = Effect.fn('updates.makeAutomaticUpdates')(function* (
  store: Pick<EventStore, 'setting' | 'saveSetting'>,
  onEnable: () => void,
): Effect.fn.Return<AutomaticUpdates, StoreFailed> {
  const saved = yield* store.setting(AUTOMATIC_UPDATES)
  const automatic = yield* SynchronizedRef.make(saved === null ? null : saved === 'true')
  return {
    enabled: SynchronizedRef.get(automatic).pipe(Effect.map(Boolean)),
    set: (enabled, source) =>
      SynchronizedRef.modifyEffect(automatic, (current) => {
        // A window can close before the save reply arrives. Its cached setting must not undo the save.
        if (current !== null && (source === 'startup' || current === enabled))
          return Effect.succeed([current, current] as const)
        return store.saveSetting(AUTOMATIC_UPDATES, String(enabled)).pipe(
          Effect.tap(() => (enabled ? Effect.sync(onEnable) : Effect.void)),
          Effect.as([enabled, enabled] as const),
        )
      }),
  }
})

type Check = Deferred.Deferred<Update | null, DesktopFailed>

function waitForCheck(request: Check): Effect.Effect<Update | null, DesktopFailed> {
  const result = Deferred.await(request)
  return result.pipe(
    Effect.timeoutOrElse({
      duration: '2 minutes',
      // Electron cannot cancel a download. Release all waiters but keep the native request until it answers.
      orElse: () =>
        Deferred.fail(request, new DesktopFailed({ message: 'Update check timed out.' })).pipe(Effect.andThen(result)),
    }),
  )
}

interface Updates {
  check: Effect.Effect<Update | null | 'unavailable', DesktopFailed>
  ready: () => Update | null
  restart: (recover: () => void) => void
}

/** Squirrel.Mac verifies and stages the signed app before reporting a download. It installs on process exit. */
export function makeUpdates(
  native: Pick<Electron.AutoUpdater, 'on' | 'once' | 'setFeedURL' | 'checkForUpdates' | 'quitAndInstall'>,
  current: string,
  feed: string | undefined,
  announce: (update: Update) => void,
): Updates {
  let ready: Update | null = null
  let pending: Check | undefined
  const finish = (result: Exit.Exit<Update | null, DesktopFailed>): void => {
    if (pending) Deferred.doneUnsafe(pending, result)
    pending = undefined
  }

  native.on('error', () => finish(Exit.fail(failed())))
  native.on('update-not-available', () => finish(Exit.succeed(null)))
  native.on('update-downloaded', (_event, _notes, version) => {
    if (!pending || !isNewer(version, current)) {
      finish(Exit.fail(failed()))
      return
    }
    ready = { version, url: `${RELEASES}/tag/v${version}` }
    finish(Exit.succeed(ready))
    announce(ready)
  })

  // A second native check starts a second download, even when the first is still running.
  const check = Effect.suspend((): Updates['check'] => {
    if (feed === undefined) return Effect.succeed('unavailable')
    if (ready) return Effect.succeed(ready)
    if (pending) return waitForCheck(pending)
    const request = Deferred.makeUnsafe<Update | null, DesktopFailed>()
    pending = request
    return Effect.try({
      try: () => {
        native.setFeedURL({ url: feed, serverType: 'json' })
        if (pending) native.checkForUpdates()
      },
      catch: failed,
    }).pipe(
      Effect.tapError((error) => Effect.sync(() => finish(Exit.fail(error)))),
      Effect.andThen(waitForCheck(request)),
    )
  })
  const restart = (recover: () => void): void => {
    if (!ready) return
    // Electron can close the windows and then fail to write the relaunch request.
    native.once('error', recover)
    native.quitAndInstall()
  }
  return { check, ready: () => ready, restart }
}
