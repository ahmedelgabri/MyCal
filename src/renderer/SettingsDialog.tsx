import { useQuery } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import type { JSX } from 'react'

import { openGoogleSetup } from './GoogleSetup'
import { enableGuestSuggestions } from './GuestSuggestions'
import { SettingsForm } from './kit/forms/SettingsForm'
import type { AccountLine, SettingsActions } from './kit/forms/SettingsForm'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { accountsQuery, feedsQuery, macAccountName, macCalendarsQuery } from './sources'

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

/** What MyCal reads: each account, the accounts of this Mac, and the calendars from links. */
function useAccountLines(): AccountLine[] {
  const accounts = useQuery(accountsQuery).data?.accounts ?? []
  const mac = useQuery(macCalendarsQuery).data?.calendars ?? []
  const feeds = useQuery(feedsQuery).data ?? []
  const macAccounts = [...new Set(mac.map((calendar) => calendar.account))]
  return [
    ...accounts.map((account) => ({
      name: account.email,
      detail: `Google, ${counted(account.calendars.length, 'calendar')}`,
    })),
    ...macAccounts.map((account) => ({
      name: macAccountName(account),
      detail: `This Mac, ${counted(mac.filter((calendar) => calendar.account === account).length, 'calendar')}`,
    })),
    ...(feeds.length > 0 ? [{ name: 'From a link', detail: counted(feeds.length, 'calendar') }] : []),
  ]
}

const versionQuery = {
  queryKey: ['app-version'],
  queryFn: async (): Promise<string> => window.calendar.appVersion(),
  staleTime: Infinity,
}

function SettingsDialog({ store, onClose }: { store: SettingsStore; onClose: () => void }): JSX.Element {
  return (
    <SettingsForm
      settings={useSelector(store.state)}
      onChange={(change) => {
        store.update(change)
      }}
      actions={actionsFor(store)}
      accounts={useAccountLines()}
      version={useQuery(versionQuery).data ?? ''}
      onClose={onClose}
    />
  )
}

let isOpen = false

export function openSettings(store: SettingsStore): void {
  if (isOpen) return
  isOpen = true
  void openPopup<never>((close) => (
    <SettingsDialog
      store={store}
      onClose={() => {
        isOpen = false
        close(null)
      }}
    />
  ))
}
