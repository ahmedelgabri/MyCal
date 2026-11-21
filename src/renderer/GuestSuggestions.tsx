import { errorText } from './errors'
import { GuestSuggestionsSetup } from './kit/forms/GuestSuggestionsSetup'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'

/**
 * Turns guest suggestions on: explains what MyCal will read and what the user's Google project needs,
 * then signs in again to each account so the user can allow it. Returns what to tell the user.
 */
export async function enableGuestSuggestions(store: SettingsStore): Promise<string | null> {
  const { accounts } = await window.calendar.listAccounts()
  const go = await openPopup<boolean>((close) => (
    <GuestSuggestionsSetup
      copy={(text) => {
        void window.calendar.copyText(text)
      }}
      accounts={accounts.map((a) => a.email)}
      close={close}
    />
  ))
  if (go !== true) return null
  // The main process must know before the sign-ins, so they ask for the extra permissions.
  await window.calendar.setContactSuggestions(true)
  store.update({ suggestGuests: true })
  const failed: string[] = []
  for (const account of accounts) {
    try {
      // One browser sign-in at a time; two at once would land on one page.
      // oxlint-disable-next-line no-await-in-loop
      await window.calendar.reconnectAccount(account.id)
    } catch (error) {
      failed.push(`${account.email}: ${errorText(error)}`)
    }
  }
  const read = (await window.calendar.listAccounts()).accounts.filter((a) => a.contacts === true).length
  if (failed.length > 0) return `Guest suggestions: ${failed.join('\n')}`
  return read === accounts.length
    ? 'Guest suggestions are on.'
    : `Guest suggestions are on for ${read} of ${accounts.length} accounts. The others did not allow MyCal to read contacts.`
}
