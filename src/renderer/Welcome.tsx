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
import { openPopup } from './popup'

export type WelcomeChoice = 'mac' | 'google' | 'link'

const CHOICES: { choice: WelcomeChoice; title: string; note: string }[] = [
  {
    choice: 'mac',
    title: 'Calendars on this Mac',
    note: 'iCloud, Exchange and the others in macOS Calendar. One click, then macOS asks for permission.',
  },
  {
    choice: 'google',
    title: 'Google',
    note: 'Needs a Google Cloud project of your own. Setting it up takes about 10 minutes.',
  },
  { choice: 'link', title: 'Calendar from a link', note: 'A calendar someone publishes as an iCal link. Read only.' },
]

function Welcome({ close }: { close: (choice: WelcomeChoice | null) => void }): JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close(null)
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Welcome to MyCal</DialogTitle>
          <DialogDescription>
            Where are your calendars? Pick one to start with. You can add the others later, in the sidebar.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {CHOICES.map(({ choice, title, note }) => (
            <Button
              key={choice}
              variant="outline"
              className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
              onClick={() => {
                close(choice)
              }}
            >
              <span className="font-medium">{title}</span>
              <span className="text-xs font-normal text-muted-foreground">{note}</span>
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              close(null)
            }}
          >
            Not now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Asks a new user where their calendars are. Resolves to null when they put it off. */
export const openWelcome = async (): Promise<WelcomeChoice | null> =>
  openPopup<WelcomeChoice>((close) => <Welcome close={close} />)
