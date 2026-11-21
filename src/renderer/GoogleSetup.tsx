import { useState, type JSX } from 'react'

import type { GoogleClientStatus } from '../shared/types'
import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog'
import { Input } from './components/ui/input'
import { confirmDiscard } from './Dialogs'
import { errorText } from './errors'
import { openPopup } from './popup'

const GUIDE_URL = 'https://github.com/ahmedelgabri/MyCal#google-project'

function GoogleSetup({
  status,
  close,
}: {
  status: GoogleClientStatus
  close: (saved: true | null) => void
}): JSX.Element {
  const [id, setId] = useState(status.clientId)
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)

  const save = async (): Promise<void> => {
    try {
      await window.calendar.saveGoogleClient({ id, secret })
      close(true)
    } catch (err) {
      setError(errorText(err))
    }
  }

  const importFile = async (): Promise<void> => {
    try {
      if (await window.calendar.importGoogleClient()) close(true)
    } catch (err) {
      setError(errorText(err))
    }
  }

  const remove = async (): Promise<void> => {
    await window.calendar.saveGoogleClient(null)
    close(true)
  }

  const cancel = async (): Promise<void> => {
    const dirty = id !== status.clientId || secret !== ''
    if (!dirty || (await confirmDiscard())) close(null)
  }

  return (
    <Dialog
      open
      // A form: a stray click outside must not lose what was pasted.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) void cancel()
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Connect MyCal to Google</DialogTitle>
          <DialogDescription>
            MyCal signs in to Google through a Google Cloud project of your own. Create one, add an OAuth client of type
            “Desktop app”, and import the JSON file Google gives for it, or paste its client ID and secret here.{' '}
            <a href={GUIDE_URL} target="_blank" rel="noreferrer">
              Step-by-step guide
            </a>
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Input
            type="text"
            aria-label="Client ID"
            placeholder="Client ID"
            autoComplete="off"
            spellCheck={false}
            value={id}
            onChange={(e) => {
              setId(e.currentTarget.value)
            }}
          />
          <Input
            type="password"
            aria-label="Client secret"
            placeholder="Client secret"
            autoComplete="off"
            value={secret}
            onChange={(e) => {
              setSecret(e.currentTarget.value)
            }}
          />
          <p className="text-muted-foreground">
            Both are stored on this Mac only, encrypted with a key in your macOS Keychain.
          </p>
          {error !== null && <p className="text-destructive">{error}</p>}
          <DialogFooter>
            {status.source === 'saved' && (
              <Button
                variant="ghost"
                className="mr-auto"
                onClick={() => {
                  void remove()
                }}
              >
                Remove
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                close(null)
              }}
            >
              Not now
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                void importFile()
              }}
            >
              Import JSON file
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Asks for the Google client ID and secret. Resolves true when they were saved or removed. */
export async function openGoogleSetup(): Promise<boolean> {
  const status = await window.calendar.googleClient()
  return (await openPopup<true>((close) => <GoogleSetup status={status} close={close} />)) === true
}
