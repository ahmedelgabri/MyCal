import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { GoogleClientStatus, MacPlace } from '../shared/types'
import { versionQuery } from './app-version'
import { openGoogleSetup } from './GoogleSetup'
import { enableGuestSuggestions } from './GuestSuggestions'
import { SettingsForm } from './kit/forms/SettingsForm'
import type { AccountLine, GoogleProjectLine, SettingsActions } from './kit/forms/SettingsForm'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { accountsQuery, feedsQuery, macAccountName, macCalendarsQuery } from './sources'

/** The place macOS gave, or null when it gave none. */
export const placeOf = ({ latitude, longitude }: MacPlace): { latitude: number; longitude: number } | null =>
  latitude === undefined || longitude === undefined ? null : { latitude, longitude }

function actionsFor(store: SettingsStore): SettingsActions {
  return {
    testNotification: () => {
      void window.calendar.testNotification()
    },
    openNotificationSettings: () => {
      void window.calendar.openNotificationSettings()
    },
    enableGuestSuggestions: async () => enableGuestSuggestions(store),
    // A helper that fails is the same to the user as a "no": the switch goes back and says why.
    setMacContactSuggestions: async (enabled) =>
      (await window.calendar.setMacContactSuggestions(enabled).catch(() => 'denied' as const)) === 'granted',
    openContactsPrivacySettings: () => {
      void window.calendar.openContactsPrivacySettings()
    },
    setRealSun: async (enabled) => {
      if (!enabled) {
        // Off also forgets the place.
        store.update({ realSun: false, sunPlace: null })
        return true
      }
      const sunPlace = placeOf(await window.calendar.macPlace(true).catch(() => ({ access: 'denied' as const })))
      store.update({ realSun: sunPlace !== null, sunPlace })
      return sunPlace !== null
    },
    openLocationPrivacySettings: () => {
      void window.calendar.openLocationPrivacySettings()
    },
    openGoogleSetup: () => {
      void openGoogleSetup()
    },
    copyDebugInfo: () => {
      void window.calendar.copyDebugInfo()
    },
    checkForUpdate: async () =>
      window.calendar.checkForUpdate().then(
        (update) => (update ? `MyCal ${update.version} is out.` : 'Up to date.'),
        () => 'MyCal could not look. Try again later.',
      ),
  }
}

const counted = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`

/** What Settings can take away. Each asks first, as the same action in the sidebar does. */
export interface Removers {
  removeAccount: (account: { id: string; email: string }) => void
  removeFeed: (feed: { id: string; title: string }) => void
}

/** What MyCal reads: each account, the calendars of this Mac, and each calendar from a link. */
function useAccountLines({ removeAccount, removeFeed }: Removers): AccountLine[] {
  const accounts = useQuery(accountsQuery).data?.accounts ?? []
  const mac = useQuery(macCalendarsQuery).data?.calendars ?? []
  const feeds = useQuery(feedsQuery).data ?? []
  const [first = '', ...others] = [...new Set(mac.map((calendar) => macAccountName(calendar.account)))]
  return [
    ...accounts.map((account) => ({
      name: account.email,
      detail: `Google, ${counted(account.calendars.length, 'calendar')}.${account.needsSignIn === true ? ' Signed out.' : ''}`,
      action: {
        label: 'Sign out',
        run: (): void => {
          removeAccount(account)
        },
      },
    })),
    ...(mac.length > 0
      ? [
          {
            name: 'Calendars on this Mac',
            detail: `${first}${others.length > 0 ? ` and ${counted(others.length, 'more account')}` : ''}, ${counted(mac.length, 'calendar')}.`,
            action: {
              label: 'Open macOS settings',
              run: (): void => {
                void window.calendar.openMacPrivacySettings()
              },
            },
          },
        ]
      : []),
    ...feeds.map((feed) => ({
      name: feed.title,
      detail: `From a link, read-only.${feed.error === undefined ? '' : ' The last read failed.'}`,
      action: {
        label: 'Remove',
        run: (): void => {
          removeFeed(feed)
        },
      },
    })),
  ]
}

const googleClientQuery = {
  queryKey: ['google-client'],
  queryFn: async (): Promise<GoogleClientStatus> => window.calendar.googleClient(),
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

function SettingsDialog({
  store,
  removers,
  onClose,
}: {
  store: SettingsStore
  removers: Removers
  onClose: () => void
}): JSX.Element {
  const client = useQueryClient()
  const actions = actionsFor(store)
  return (
    <SettingsForm
      settings={useSelector(store.state)}
      onChange={(change) => {
        store.update(change)
      }}
      actions={{
        ...actions,
        openGoogleSetup: () => {
          // The row shows the client ID, so it is read again once the form closes.
          void openGoogleSetup().then(async () => client.invalidateQueries(googleClientQuery))
        },
      }}
      accounts={useAccountLines(removers)}
      project={projectLine(useQuery(googleClientQuery).data)}
      version={useQuery(versionQuery).data ?? ''}
      onClose={onClose}
    />
  )
}

let isOpen = false

export function openSettings(store: SettingsStore, removers: Removers): void {
  if (isOpen) return
  isOpen = true
  void openPopup<never>((close) => (
    <SettingsDialog
      store={store}
      removers={removers}
      onClose={() => {
        isOpen = false
        close(null)
      }}
    />
  ))
}
