import type { Effect } from 'effect'
import type { JSX } from 'react'

import { Button } from '../Button'
import { CopyButton } from '../CopyButton'
import { Dialog, DialogActions } from '../Dialog'

const SCOPES = ['contacts.readonly', 'contacts.other.readonly', 'directory.readonly']

/** Says what guest suggestions read and what the user must do in their Google project first. */
export function GuestSuggestionsSetup({
  accounts,
  copy,
  close,
}: {
  accounts: string[]
  /** Puts the scopes on the clipboard, to paste them at Google. */
  copy: (text: string) => Effect.Effect<void, unknown>
  close: (go: boolean | null) => void
}): JSX.Element {
  return (
    <Dialog
      title="Suggest guests from Google contacts"
      description={
        <>
          MyCal reads the names and mail addresses of your contacts, the people you wrote to and, at work, your
          organization. It keeps them on this Mac only, to suggest guests while you type.
        </>
      }
      width="form"
      onClose={() => {
        close(null)
      }}
    >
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
          .{' '}
          <CopyButton look="quiet" size="s" copy={copy(SCOPES.join(' '))}>
            Copy them
          </CopyButton>
        </li>
        <li>
          Click Continue. Your browser opens once for each account
          {accounts.length > 0 && ` (${accounts.join(', ')})`}, so you can allow it.
        </li>
      </ol>
      <DialogActions>
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button look="primary" onClick={() => close(true)}>
          Continue
        </Button>
      </DialogActions>
    </Dialog>
  )
}
