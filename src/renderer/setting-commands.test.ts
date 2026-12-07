import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CommandLineStatus } from '../shared/commands'
import { commandsFor, type Command, type CommandContext } from './commands'
import { settingCommands, type SettingCommandsContext } from './setting-commands'
import type { SettingsActions } from './setting-list'
import { DEFAULT_SETTINGS } from './settings'

const nothing = (): void => undefined

function using(commandLine?: CommandLineStatus): SettingCommandsContext {
  const actions: SettingsActions = {
    testNotification: nothing,
    openNotificationSettings: nothing,
    enableGuestSuggestions: Effect.succeed(null),
    enableWorkspaceRooms: Effect.succeed(null),
    setMacContactSuggestions: (enabled) => Effect.succeed(enabled),
    openContactsPrivacySettings: nothing,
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
    commandLine,
    accounts: [],
    openLink: vi.fn<(url: string) => void>(),
    // The actions here answer at once.
    run: (effect) => {
      Effect.runSync(effect)
    },
  }
}

const find = (commands: Command[], id: string): Command => {
  const found = commands.find((command) => command.id === `setting:${id}`)
  if (!found) throw new Error(`No command "${id}"`)
  return found
}

describe('settingCommands', () => {
  it('turns a switch over and says its value', () => {
    const context = using()
    const weekends = find(settingCommands(context), 'showWeekends')
    expect(weekends.hint).toBe('On')
    weekends.run()
    expect(context.change).toHaveBeenCalledWith({ showWeekends: false })
  })

  it('lists the values of a choice, the one it has now marked, and sets the one picked', () => {
    const context = using()
    const weekStart = find(settingCommands(context), 'weekStart')
    expect(weekStart.values?.map((value) => value.current)).toEqual([true, false, false])
    weekStart.values?.[1]?.run()
    expect(context.change).toHaveBeenCalledWith({ weekStart: 0 })
  })

  it('opens Settings at the field of a setting that is typed', () => {
    const context = using()
    const start = find(settingCommands(context), 'workStart')
    expect(start.hint).toMatch(/· In Settings$/u)
    start.run()
    expect(context.openSettings).toHaveBeenCalledWith({ section: 'Calendar', focus: 'workStart' })
  })

  it('names the mycal command after its state, and opens Settings at it to say why it failed', () => {
    expect(settingCommands(using()).some((command) => command.id === 'setting:commandLine')).toBe(false)
    expect(settingCommands(using({ state: 'installed', dir: '/usr/local/bin' })).map((c) => c.label)).toContain(
      'Remove the mycal command…',
    )
    const context = using({ state: 'none', dir: '/usr/local/bin' })
    find(settingCommands(context), 'commandLine').run()
    expect(context.openSettings).toHaveBeenCalledWith({
      section: 'General',
      focus: 'commandLine',
      note: { row: 'commandLine', text: 'The password was cancelled.' },
    })
  })

  it('opens Settings at a permission macOS refused', () => {
    const context = using()
    find(settingCommands(context), 'suggestMacContacts').run()
    expect(context.openSettings).toHaveBeenCalledWith({
      section: 'Events',
      note: { row: 'suggestMacContacts', text: '' },
    })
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

describe('commandsFor, with settings', () => {
  const menu = {
    now: new Date(2026, 10, 18, 15),
    dayFirst: true,
    dayCount: 4,
    people: true,
    keyFor: () => '',
    goTo: nothing,
    showView: nothing,
    newEvent: nothing,
    openSettings: nothing,
    toggleSidebar: nothing,
    refresh: nothing,
    importFile: nothing,
    showPerson: nothing,
  } satisfies CommandContext
  const settings = settingCommands(using())

  it('lists settings only once something is typed, after the commands, found by their group too', () => {
    expect(commandsFor('', menu, [], settings).some((command) => command.setting === true)).toBe(false)
    const week = commandsFor('week', menu, [], settings).map((command) => command.id)
    expect(week[0]).toBe('week')
    expect(week.slice(1, 4).toSorted()).toEqual([
      'setting:showWeekNumbers',
      'setting:showWeekends',
      'setting:weekStart',
    ])
    // By the group, Menu bar, for one of them.
    expect(commandsFor('menu bar', menu, [], settings).map((command) => command.id)).toEqual([
      'setting:menuBarAllDay',
      'setting:menuBarDays',
    ])
  })
})
