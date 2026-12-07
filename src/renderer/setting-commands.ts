import { Effect } from 'effect'

import type { CommandLineStatus } from '../shared/commands'
import type { Command } from './commands'
import type { AccountLine, SettingsActions } from './setting-list'
import {
  CHOICES,
  RELEASES_URL,
  TOGGLES,
  type AnyChoiceSpec,
  type ChoiceSetting,
  type NoteRow,
  type SettingSpec,
  type SettingsSection,
  type SettingsStart,
  type ToggleSetting,
} from './setting-list'
import type { Settings } from './settings'
import { displayKey, resolveShortcuts, SHORTCUTS } from './shortcut-keys'

export interface SettingCommandsContext {
  settings: Settings
  change: (change: Partial<Settings>) => void
  actions: SettingsActions
  openSettings: (start: SettingsStart) => void
  /** Whether a Google account is connected: what works only with one is left out without it. */
  google: boolean
  /** Whether the `mycal` command is installed; unknown until MyCal has said. */
  commandLine: CommandLineStatus | undefined
  accounts: AccountLine[]
  openLink: (url: string) => void
  /** Starts an action, as a click does. */
  run: (effect: Effect.Effect<unknown, unknown>) => void
}

const IN_SETTINGS = 'In Settings'

const setting = (
  id: string,
  label: string,
  keywords: string,
  more: Partial<Command> & Pick<Command, 'run'>,
): Command => ({
  id: `setting:${id}`,
  label,
  keywords,
  setting: true,
  ...more,
})

const wordsOf = ({ group }: SettingSpec): string => group

/**
 * Turns a switch over. The ones that ask Google or macOS first run as in Settings; when that has
 * something to say, Settings opens at the switch and says it.
 */
function flip(name: ToggleSetting, context: SettingCommandsContext): () => void {
  const { settings, change, actions, openSettings, run } = context
  const on = !settings[name]
  const { section } = TOGGLES[name]
  // A note, or a refusal, which the row words itself.
  const tellIn = (row: NoteRow) => (said: string | boolean | null) => {
    if (said === null || said === false) return
    openSettings({ section, note: { row, text: said === true ? '' : said } })
  }
  const asked = (): Effect.Effect<void> | undefined => {
    if (name === 'suggestGuests' && on) return actions.enableGuestSuggestions.pipe(Effect.map(tellIn(name)))
    if (name === 'workspaceRooms' && on) return actions.enableWorkspaceRooms.pipe(Effect.map(tellIn(name)))
    if (name === 'suggestMacContacts') return actions.setMacContactSuggestions(on).pipe(Effect.map(tellIn(name)))
    if (name === 'realSun') return actions.setRealSun(on).pipe(Effect.map(tellIn(name)))
    return undefined
  }
  return () => {
    const ask = asked()
    if (ask === undefined) change({ [name]: on })
    else run(ask)
  }
}

function toggleCommands(context: SettingCommandsContext): Command[] {
  return (Object.keys(TOGGLES) as ToggleSetting[])
    .filter((name) => name !== 'realSun' || context.settings.sky)
    .filter((name) => context.google || (TOGGLES[name] as SettingSpec).google !== true)
    .map((name) => {
      const spec: SettingSpec = TOGGLES[name]
      return setting(name, spec.command ?? spec.label, wordsOf(spec), {
        hint: context.settings[name] ? 'On' : 'Off',
        run: flip(name, context),
      })
    })
}

function choiceCommands({ settings, change, openSettings }: SettingCommandsContext): Command[] {
  return (Object.keys(CHOICES) as ChoiceSetting[]).map((name) => {
    const spec: AnyChoiceSpec = CHOICES[name]
    const now = spec.choices.find((choice) => choice.value === settings[name])
    return setting(name, spec.command ?? spec.label, wordsOf(spec), {
      ...(now === undefined ? {} : { hint: now.label }),
      // The command menu lists the values instead; anywhere else, Settings shows them.
      run: () => {
        openSettings({ section: spec.section })
      },
      values: spec.choices.map((choice) => ({
        id: String(choice.value),
        label: choice.label,
        current: choice === now,
        run: () => {
          change({ [name]: choice.value })
        },
      })),
    })
  })
}

/** Settings that take a time, a key or text: they open Settings at their field. */
function typedCommands({ settings, openSettings }: SettingCommandsContext): Command[] {
  const at = (section: SettingsSection, focus: string) => () => {
    openSettings({ section, focus })
  }
  const keys = resolveShortcuts(settings.shortcuts)
  return [
    setting('workStart', 'Working hours start', '', {
      hint: `${settings.workStart} · ${IN_SETTINGS}`,
      run: at('Calendar', 'workStart'),
    }),
    setting('workEnd', 'Working hours end', '', {
      hint: `${settings.workEnd} · ${IN_SETTINGS}`,
      run: at('Calendar', 'workEnd'),
    }),
    ...SHORTCUTS.map(({ action, label }) =>
      setting(`shortcut-${action}`, `Shortcut for ${label}`, 'Keyboard shortcuts keys', {
        hint: `${keys[action] === '' ? 'None' : displayKey(keys[action])} · ${IN_SETTINGS}`,
        run: at('Shortcuts', `shortcut-${action}`),
      }),
    ),
    setting('googleProject', 'Google project', 'client ID secret account', {
      hint: IN_SETTINGS,
      run: at('Accounts', 'googleProject'),
    }),
  ]
}

/** What the buttons of Settings do. */
function actionCommands(context: SettingCommandsContext): Command[] {
  const { actions, commandLine, openSettings, change, run } = context
  const cli = commandLine?.state === 'none' || commandLine?.state === 'installed' ? commandLine.state : null
  return [
    setting('resetShortcuts', 'Reset all shortcuts to the defaults', 'Keyboard shortcuts keys', {
      run: () => {
        change({ shortcuts: {} })
      },
    }),
    setting('testNotification', 'Send a test notification', 'Notifications', { run: actions.testNotification }),
    setting('notificationSettings', 'Open the macOS settings for notifications', 'Notifications', {
      run: actions.openNotificationSettings,
    }),
    ...(cli === null
      ? []
      : [
          setting(
            'commandLine',
            cli === 'none' ? 'Install the mycal command…' : 'Remove the mycal command…',
            'Command line terminal cli',
            {
              hint: 'Asks for your password',
              run: () => {
                run(
                  (cli === 'none' ? actions.installCommandLine : actions.removeCommandLine).pipe(
                    Effect.asVoid,
                    Effect.catch((failure) =>
                      Effect.sync(() => {
                        openSettings({
                          section: 'General',
                          focus: 'commandLine',
                          note: { row: 'commandLine', text: failure.message },
                        })
                      }),
                    ),
                  ),
                )
              },
            },
          ),
        ]),
    setting('checkForUpdate', 'Check for a new version', 'About update', {
      run: () => {
        run(
          actions.checkForUpdate.pipe(
            Effect.map((text) => {
              openSettings({ section: 'About', focus: 'checkForUpdate', note: { row: 'version', text } })
            }),
          ),
        )
      },
    }),
    setting('releaseNotes', 'What is new in MyCal', 'About release notes', {
      run: () => {
        context.openLink(RELEASES_URL)
      },
    }),
    setting('debugInfo', 'Copy debug info', 'About report a problem', {
      run: () => {
        context.run(actions.copyDebugInfo)
      },
    }),
    ...context.accounts.flatMap(({ id, name, action }) =>
      action === undefined
        ? []
        : [setting(`account:${id}`, `${action.label}: ${name}`, 'Accounts', { run: action.run })],
    ),
  ]
}

/** Everything Settings has, as commands: a switch turns over, a choice lists its values, a field opens Settings there. */
export function settingCommands(context: SettingCommandsContext): Command[] {
  return [...toggleCommands(context), ...choiceCommands(context), ...typedCommands(context), ...actionCommands(context)]
}
