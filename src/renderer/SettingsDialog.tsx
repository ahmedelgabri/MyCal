import { useSelector } from '@tanstack/react-store'
import type { JSX } from 'react'

import { openGoogleSetup } from './GoogleSetup'
import { enableGuestSuggestions } from './GuestSuggestions'
import { SettingsForm } from './kit/forms/SettingsForm'
import type { SettingsActions } from './kit/forms/SettingsForm'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'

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
  }
}

function SettingsDialog({ store, onClose }: { store: SettingsStore; onClose: () => void }): JSX.Element {
  return (
    <SettingsForm
      settings={useSelector(store.state)}
      onChange={(change) => {
        store.update(change)
      }}
      actions={actionsFor(store)}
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
