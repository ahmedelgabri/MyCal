import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { useEffect, type JSX } from 'react'

import { PROVIDER_LABELS } from '../shared/sources'
import { counted } from '../shared/text'
import type { GoogleClientStatus, MacPlace } from '../shared/types'
import { versionAtom } from './app-version'
import { askMain } from './asked-list'
import { calendar } from './calendar-api'
import type { Command } from './commands'
import { openGoogleSetup } from './Dialogs'
import { run, useScoped } from './dom-effects'
import { SettingsForm } from './kit/forms/SettingsForm'
import { readyMessage } from './kit/UpdateNotice'
import { openPopup } from './popup'
import { keptAtom, registry } from './registry'
import { settingCommands } from './setting-commands'
import type { AccountLine, GoogleProjectLine, SettingsActions, SettingsStart } from './setting-list'
import type { Settings, SettingsStore } from './settings'
import { accountsAnswer, feedsAnswer, hasGoogle, macAccountName, macCalendarsAnswer } from './sources'
import { loadAllThemeFonts } from './theme-fonts'

/** The place macOS gave, or null when it gave none. */
const placeOf = ({ latitude, longitude }: MacPlace): { latitude: number; longitude: number } | null =>
  latitude === undefined || longitude === undefined ? null : { latitude, longitude }

function actionsFor(store: SettingsStore): SettingsActions {
  return {
    testNotification: () => {
      run(calendar.testNotification())
    },
    openNotificationSettings: () => {
      run(calendar.openNotificationSettings())
    },
    // Off also forgets the place.
    setRealSun: (enabled) =>
      enabled
        ? calendar.macPlace(true).pipe(
            Effect.map(placeOf),
            Effect.orElseSucceed(() => null),
            Effect.map((sunPlace) => {
              store.update({ realSun: sunPlace !== null, sunPlace })
              return sunPlace === null
            }),
          )
        : Effect.sync(() => {
            store.update({ realSun: false, sunPlace: null })
            return false
          }),
    openLocationPrivacySettings: () => {
      run(calendar.openLocationPrivacySettings())
    },
    openGoogleSetup: () => {
      run(openGoogleSetup())
    },
    copyDebugInfo: calendar.copyDebugInfo(),
    installCommandLine: calendar.installCommandLine().pipe(Effect.tap(askCommandLineAgain)),
    removeCommandLine: calendar.removeCommandLine().pipe(Effect.tap(askCommandLineAgain)),
    checkForUpdate: calendar.checkForUpdate().pipe(
      Effect.map((update) => {
        if (update === 'unavailable') return 'Update checks are unavailable in this build.'
        return update ? readyMessage(update.version) : 'Up to date.'
      }),
      Effect.orElseSucceed(() => 'Could not check or download the update. Try again later.'),
    ),
  }
}

/** What Settings asks the app to do with accounts. A removal asks first, as the same action in the sidebar does. */
export interface AccountActions {
  removeAccount: (account: { id: string; email: string }) => void
  removeFeed: (feed: { id: string; title: string }) => void
  /** Adds a Google account, through the Google project just saved. */
  signInToGoogle: () => void
}

/** What MyCal reads: each account, the calendars of this Mac, and each calendar from a link. */
function useAccountLines({ removeAccount, removeFeed }: AccountActions): AccountLine[] {
  const accounts = useAtomValue(accountsAnswer)?.accounts ?? []
  const mac = useAtomValue(macCalendarsAnswer)?.calendars ?? []
  const feeds = useAtomValue(feedsAnswer) ?? []
  const [first = '', ...others] = [...new Set(mac.map(({ account }) => macAccountName(account)))]
  return [
    ...accounts.map((account) => ({
      id: account.id,
      name: account.email,
      detail: `${PROVIDER_LABELS[account.provider]}, ${counted(account.calendars.length, 'calendar')}.${account.needsSignIn === true ? ' Signed out.' : ''}`,
      action: {
        label: 'Sign out',
        run: () => {
          removeAccount(account)
        },
      },
    })),
    ...(mac.length > 0
      ? [
          {
            id: 'mac',
            name: 'Calendars on this Mac',
            detail: `${first}${others.length > 0 ? ` and ${counted(others.length, 'more account')}` : ''}, ${counted(mac.length, 'calendar')}.`,
            action: {
              label: 'Open macOS settings',
              run: () => {
                run(calendar.openMacPrivacySettings())
              },
            },
          },
        ]
      : []),
    ...feeds.map((feed) => ({
      id: feed.id,
      name: feed.title,
      detail: `From a link, read-only.${feed.error === undefined ? '' : ' The last read failed.'}`,
      action: {
        label: 'Remove',
        run: () => {
          removeFeed(feed)
        },
      },
    })),
  ]
}

/** MyCal's Google project. It can change outside Settings too, from "Add an account". */
const googleClientAtom = Atom.keepAlive(Atom.make(askMain(calendar.googleClient())))
// Asked again while Settings shows, when the window comes back into view.
const shownGoogleClient = Atom.refreshOnWindowFocus(googleClientAtom)

/** Whether the `mycal` command is on PATH, asked again each time Settings opens. */
const commandLineAtom = Atom.make(askMain(calendar.commandLine()))
/**
 * After an install or a removal. A menu that is closing still reads the atom until its animation ends, so
 * one opened meanwhile would otherwise show the old state.
 */
const askCommandLineAgain = Effect.sync(() => {
  registry.refresh(commandLineAtom)
})

/** Asks for the Google project again each time Settings opens; the one known shows meanwhile. */
function useGoogleClient(): GoogleClientStatus | undefined {
  const refresh = useAtomRefresh(googleClientAtom)
  useEffect(() => {
    // The first read asks already.
    if (!AsyncResult.isInitial(registry.get(googleClientAtom))) refresh()
  }, [refresh])
  return Option.getOrUndefined(AsyncResult.value(useAtomValue(shownGoogleClient)))
}

/** "4821…apps.googleusercontent.com": enough of a client ID to know which one it is. */
const shortId = (id: string): string => (id.includes('.') ? `${id.slice(0, 4)}…${id.slice(id.indexOf('.') + 1)}` : id)

function projectLine(status: GoogleClientStatus | undefined): GoogleProjectLine {
  if (status === undefined || status.source === 'none')
    return { detail: 'MyCal has no Google project yet.', action: 'Set up…' }
  return {
    detail: status.source === 'built-in' ? 'Built into this MyCal.' : shortId(status.clientId),
    action: 'Change…',
  }
}

const updateSaveFailed = keptAtom(false)

function changeSettings(store: SettingsStore, accountActions: AccountActions) {
  return (change: Partial<Settings>): void => {
    if (change.checkForUpdates === undefined) {
      store.update(change)
      return
    }
    // The menu bar can keep checking after the window closes. Show the choice only once it is saved.
    run(
      calendar.setAutomaticUpdates(change.checkForUpdates, 'user').pipe(
        Effect.match({
          onSuccess: () => {
            registry.set(updateSaveFailed, false)
            store.update(change)
          },
          onFailure: () => {
            registry.set(updateSaveFailed, true)
            openSettings(store, accountActions, { section: 'General' })
          },
        }),
      ),
    )
  }
}

function SettingsDialog({
  store,
  accountActions,
  start,
  onClose,
}: {
  store: SettingsStore
  accountActions: AccountActions
  start?: SettingsStart | undefined
  onClose: () => void
}): JSX.Element {
  const actions = actionsFor(store)
  const refreshProject = useAtomRefresh(googleClientAtom)
  useScoped(() => loadAllThemeFonts, [])
  return (
    <SettingsForm
      settings={useAtomValue(store.state)}
      onChange={changeSettings(store, accountActions)}
      updateSaveFailed={useAtomValue(updateSaveFailed)}
      actions={{
        ...actions,
        openGoogleSetup: () => {
          run(
            openGoogleSetup().pipe(
              Effect.flatMap((result) =>
                Effect.sync(() => {
                  // The row shows the client ID, so it is read again once the form closes.
                  refreshProject()
                  if (result === 'saved') {
                    onClose()
                    accountActions.signInToGoogle()
                  }
                }),
              ),
            ),
          )
        },
      }}
      accounts={useAccountLines(accountActions)}
      google={useAtomValue(hasGoogle)}
      project={projectLine(useGoogleClient())}
      version={AsyncResult.getOrElse(useAtomValue(versionAtom), () => '')}
      commandLine={Option.getOrUndefined(AsyncResult.value(useAtomValue(commandLineAtom)))}
      {...(start === undefined ? {} : { start })}
      onClose={onClose}
    />
  )
}

let isOpen = false

/** Everything Settings has, as commands for the command menu, with the values and accounts of now. */
export function useSettingCommands(store: SettingsStore, accountActions: AccountActions): Command[] {
  return settingCommands({
    settings: useAtomValue(store.state),
    change: changeSettings(store, accountActions),
    actions: actionsFor(store),
    openSettings: (start) => {
      openSettings(store, accountActions, start)
    },
    google: useAtomValue(hasGoogle),
    commandLine: Option.getOrUndefined(AsyncResult.value(useAtomValue(commandLineAtom))),
    accounts: useAccountLines(accountActions),
    openLink: (url) => {
      // MyCal's window hands a new window's link to the browser.
      window.open(url, '_blank')
    },
    run,
  })
}

/** Opens Settings, at the top of General or where `start` says. */
export function openSettings(store: SettingsStore, accountActions: AccountActions, start?: SettingsStart): void {
  if (isOpen) return
  isOpen = true
  run(
    openPopup<never>((close) => (
      <SettingsDialog
        store={store}
        accountActions={accountActions}
        start={start}
        onClose={() => {
          isOpen = false
          close(null)
        }}
      />
    )),
  )
}
