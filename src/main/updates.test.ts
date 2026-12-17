import { EventEmitter } from 'node:events'

import { expect, it, vi } from '@effect/vitest'
import { Effect, Fiber } from 'effect'

import { makeUpdates } from './updates'

// oxlint-disable-next-line unicorn/prefer-event-target -- Electron's autoUpdater implements Node's event API, not EventTarget.
class TestUpdater extends EventEmitter {
  public readonly getFeedURL = vi.fn<Electron.AutoUpdater['getFeedURL']>()
  public readonly setFeedURL = vi.fn<Electron.AutoUpdater['setFeedURL']>()
  public readonly checkForUpdates = vi.fn<Electron.AutoUpdater['checkForUpdates']>()
  public readonly quitAndInstall = vi.fn<Electron.AutoUpdater['quitAndInstall']>()
  public readonly ready = vi.fn<Parameters<typeof makeUpdates>[3]>()
  public readonly updates = makeUpdates(this, '0.4.0', 'https://example.org/releases.json', this.ready)
}

it.effect('shares one download and offers a restart only after verification', () =>
  Effect.gen(function* () {
    const native = new TestUpdater()
    const { ready, updates } = native
    const first = yield* Effect.forkChild(updates.check, { startImmediately: true })
    const second = yield* Effect.forkChild(updates.check, { startImmediately: true })
    native.emit('update-available')
    expect(updates.ready()).toBeNull()
    expect(ready).not.toHaveBeenCalled()
    native.emit('update-downloaded', {}, '', '0.4.1')
    const release = { version: '0.4.1', url: 'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.4.1' }
    expect(yield* Fiber.join(first)).toEqual(release)
    expect(yield* Fiber.join(second)).toEqual(release)
    expect(yield* updates.check).toEqual(release)
    expect(native.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(ready).toHaveBeenCalledExactlyOnceWith(release)
    expect(native.quitAndInstall).not.toHaveBeenCalled()
  }),
)

it.effect('only restarts for a staged update and lets the app recover if macOS refuses to relaunch', () =>
  Effect.gen(function* () {
    const native = new TestUpdater()
    const { updates } = native
    const recover = vi.fn<() => void>()
    updates.restart(recover)
    expect(native.quitAndInstall).not.toHaveBeenCalled()
    native.checkForUpdates.mockImplementationOnce(() => {
      native.emit('update-downloaded', {}, '', '0.4.1')
    })
    yield* updates.check
    updates.restart(recover)
    expect(native.quitAndInstall).toHaveBeenCalledOnce()
    native.emit('error', new Error('Cannot write the relaunch request'))
    expect(recover).toHaveBeenCalledOnce()
    updates.restart(recover)
    expect(native.quitAndInstall).toHaveBeenCalledTimes(2)
  }),
)

it.effect('distinguishes a failed check from an up-to-date app and permits a retry', () =>
  Effect.gen(function* () {
    const native = new TestUpdater()
    const { ready, updates } = native
    native.checkForUpdates.mockImplementationOnce(() => {
      native.emit('error', new Error('offline'))
    })
    expect((yield* Effect.flip(updates.check))._tag).toBe('DesktopFailed')
    native.checkForUpdates.mockImplementationOnce(() => {
      native.emit('update-not-available')
    })
    expect(yield* updates.check).toBeNull()
    expect(ready).not.toHaveBeenCalled()
  }),
)
