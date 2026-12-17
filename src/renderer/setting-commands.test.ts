import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { settingCommands, type SettingCommandsContext } from './setting-commands'
import type { SettingsActions } from './setting-list'
import { DEFAULT_SETTINGS } from './settings'

const nothing = (): void => undefined

function using(): SettingCommandsContext {
  const actions: SettingsActions = {
    testNotification: nothing,
    openNotificationSettings: nothing,
    setRealSun: () => Effect.succeed(false),
    openLocationPrivacySettings: nothing,
    openGoogleSetup: nothing,
    copyDebugInfo: Effect.void,
    checkForUpdate: Effect.succeed('Up to date.'),
    installCommandLine: Effect.fail({ message: 'The password was cancelled.' }),
    removeCommandLine: Effect.succeed({ state: 'none', dir: '/usr/local/bin' }),
  }
  return {
    settings: { ...DEFAULT_SETTINGS, weekStart: 1, showWeekends: true },
    change: vi.fn<SettingCommandsContext['change']>(),
    actions,
    openSettings: vi.fn<SettingCommandsContext['openSettings']>(),
    google: true,
    commandLine: undefined,
    accounts: [],
    openLink: vi.fn<(url: string) => void>(),
    // The actions here answer at once.
    run: (effect) => {
      Effect.runSync(effect)
    },
  }
}

describe('settingCommands', () => {
  it('opens the Appearance settings only when macOS refuses the location request', () => {
    const context = using()
    const command = settingCommands(context).find(({ id }) => id === 'setting:realSun')
    command?.run()
    expect(context.openSettings).not.toHaveBeenCalled()

    context.actions.setRealSun = () => Effect.succeed(true)
    command?.run()
    expect(context.openSettings).toHaveBeenCalledWith({ section: 'Appearance', note: { row: 'realSun', text: '' } })
  })

  it('tells apart two accounts with one address, as a Google and an iCloud one', () => {
    const signOut = { label: 'Sign out', run: nothing }
    const context = {
      ...using(),
      accounts: [
        { id: 'google:me', name: 'me@example.com', detail: 'Google, 3 calendars.', action: signOut },
        { id: 'icloud:me', name: 'me@example.com', detail: 'iCloud, 2 calendars.', action: signOut },
      ],
    }
    const ids = settingCommands(context).map((command) => command.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
