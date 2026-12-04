/**
 * @file The notice that calendars on this Mac go away.
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
import type { JSX } from 'react'

import { Button } from '../Button'
import { Dialog, DialogActions } from '../Dialog'

/** The day MyCal stops reading macOS Calendar. See #233. */
export const MAC_REMOVAL_DAY = '1 January 2027'

export type MoveTo = 'google' | 'icloud'

/** Tells a user who shows calendars from this Mac that this goes away, and where to move. */
export function MacRemovalNotice({ onAnswer }: { onAnswer: (to: MoveTo | null) => void }): JSX.Element {
  return (
    <Dialog
      title="Calendars on this Mac are going away"
      description={`On ${MAC_REMOVAL_DAY}, MyCal stops showing calendars from macOS Calendar. Add your Google or iCloud account to MyCal before then.`}
      width="form"
      onClose={() => {
        onAnswer(null)
      }}
    >
      <ul className="m-0 grid list-disc gap-1.5 pl-5 text-(--mc-text-2)">
        <li>Calendars on this Mac need no setup, and you can change their events. You cannot answer invitations.</li>
        <li>Google and iCloud need a short setup in MyCal. Then you can also answer invitations.</li>
        <li>
          MyCal cannot move your calendars over automatically. After you add an account, hide its calendars under
          “Calendars on this Mac”, so its events do not show twice.
        </li>
      </ul>
      <DialogActions>
        <Button
          onClick={() => {
            onAnswer(null)
          }}
        >
          Later
        </Button>
        <Button
          onClick={() => {
            onAnswer('icloud')
          }}
        >
          Add iCloud
        </Button>
        <Button
          look="primary"
          onClick={() => {
            onAnswer('google')
          }}
        >
          Add Google
        </Button>
      </DialogActions>
    </Dialog>
  )
}
