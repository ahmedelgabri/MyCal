import type { JSX } from 'react'

import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog'
import { errorText } from './errors'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'

const SCOPES = ['contacts.readonly', 'contacts.other.readonly', 'directory.readonly']

function Setup({ accounts, close }: { accounts: string[]; close: (go: boolean | null) => void }): JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close(null)
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Suggest guests from Google contacts</DialogTitle>
          <DialogDescription>
            MyCal reads the names and mail addresses of your contacts, the people you wrote to and, at work, your
            organization. It keeps them on this Mac only, to suggest guests while you type.
          </DialogDescription>
        </DialogHeader>
        <ol className="grid list-decimal gap-1.5 pl-5 text-sm">
          <li>
            In your Google Cloud project, enable the <strong>People API</strong>.
          </li>
          <li>
            Under Data Access, add the scopes{' '}
            {SCOPES.map((scope, i) => (
              <span key={scope}>
                {i > 0 && ', '}
                <code>{scope}</code>
              </span>
            ))}
            .
          </li>
          <li>
            Click Continue. Your browser opens once for each account
            {accounts.length > 0 && ` (${accounts.join(', ')})`}, so you can allow it.
          </li>
        </ol>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button onClick={() => close(true)}>Continue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Turns guest suggestions on: explains what MyCal will read and what the user's Google project needs,
 * then signs in again to each account so the user can allow it. Returns what to tell the user.
 */
export async function enableGuestSuggestions(store: SettingsStore): Promise<string | null> {
  const { accounts } = await window.calendar.listAccounts()
  const go = await openPopup<boolean>((close) => <Setup accounts={accounts.map((a) => a.email)} close={close} />)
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
