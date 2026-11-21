import type { JSX } from 'react'

import { Button } from '../Button'
import { Dialog, DialogActions } from '../Dialog'

export type WelcomeChoice = 'mac' | 'google' | 'link'

const CHOICES: { choice: WelcomeChoice; title: string; tag?: string; note: string }[] = [
  {
    choice: 'mac',
    title: 'Calendars on this Mac',
    tag: 'Easiest',
    note: 'iCloud, Exchange and the others in macOS Calendar. One click, then macOS asks for permission.',
  },
  {
    choice: 'google',
    title: 'Google',
    tag: 'Advanced',
    note: 'Needs a Google Cloud project of your own. Setting it up takes about 10 minutes.',
  },
  { choice: 'link', title: 'Calendar from a link', note: 'A calendar someone publishes as an iCal link. Read only.' },
]

/** The first thing a new user sees: where are your calendars? `close` gets the choice, or null for "Not now". */
export function Welcome({ close }: { close: (choice: WelcomeChoice | null) => void }): JSX.Element {
  return (
    <Dialog
      title="Welcome to MyCal"
      description={<>Where are your calendars? Pick one to start with. You can add the others later, in the sidebar.</>}
      width="form"
      onClose={() => {
        close(null)
      }}
    >
      <div className="grid gap-2">
        {CHOICES.map(({ choice, title, tag, note }) => (
          <Button
            key={choice}
            className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
            onClick={() => {
              close(choice)
            }}
          >
            <span className="flex items-center gap-2 font-medium">
              {title}
              {tag !== undefined && (
                <span className="rounded-full bg-(--mc-field) px-1.5 text-[11px] font-normal text-(--mc-text-2)">
                  {tag}
                </span>
              )}
            </span>
            <span className="text-xs font-normal text-(--mc-text-2)">{note}</span>
          </Button>
        ))}
      </div>
      <DialogActions>
        <Button
          look="quiet"
          onClick={() => {
            close(null)
          }}
        >
          Not now
        </Button>
      </DialogActions>
    </Dialog>
  )
}
