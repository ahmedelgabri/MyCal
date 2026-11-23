import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX } from 'react'

import type { GoogleClientStatus } from '../../../shared/types'
import { errorText } from '../../calendar-api'
import { Button } from '../Button'
import { DialogActions } from '../Dialog'
import { TextField } from '../Field'
import { Link } from '../Link'
import { FormDialog } from './FormDialog'
import type { Close } from './FormDialog'

export const GUIDE_URL = 'https://github.com/ahmedelgabri/MyCal#google-project'

/**
 * Asks for the client ID and secret of the user's Google Cloud project. `save` stores them, or removes
 * the stored ones when it gets null; what it throws is shown in the form. `close` gets true after either.
 */
export function GoogleForm({
  status,
  save: store,
  close,
}: {
  status: GoogleClientStatus
  save: (client: { id: string; secret: string } | null) => Promise<void>
  close: Close<true>
}): JSX.Element {
  const [id, setId] = useState(status.clientId)
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)

  /** Saves the client, or removes it with null, and closes; a failure stays in the form. */
  const save = async (client: { id: string; secret: string } | null): Promise<void> =>
    Effect.runPromise(
      Effect.tryPromise(async () => store(client)).pipe(
        Effect.match({
          onFailure: (failure) => {
            setError(errorText(failure.cause))
          },
          onSuccess: () => {
            close(true)
          },
        }),
      ),
    )

  return (
    <FormDialog
      title="Connect MyCal to Google"
      description={
        <>
          MyCal signs in to Google through a Google Cloud project of your own. Create one, add an OAuth client of type
          “Desktop app”, and paste its client ID and secret here. <Link href={GUIDE_URL}>Step-by-step guide</Link>
        </>
      }
      width="form"
      dirty={id !== status.clientId || secret !== ''}
      onClose={() => {
        close(null)
      }}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save({ id, secret })
        }}
      >
        <TextField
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
        <TextField
          type="password"
          aria-label="Client secret"
          placeholder="Client secret"
          autoComplete="off"
          value={secret}
          onChange={(e) => {
            setSecret(e.currentTarget.value)
          }}
        />
        <p className="text-(--mc-text-2)">
          Both are stored on this Mac only, encrypted with a key in your macOS Keychain.
        </p>
        {error !== null && <p className="text-(--mc-bad)">{error}</p>}
        <DialogActions>
          {status.source === 'saved' && (
            <Button
              look="quiet"
              className="mr-auto"
              onClick={() => {
                void save(null)
              }}
            >
              Remove
            </Button>
          )}
          <Button
            onClick={() => {
              close(null)
            }}
          >
            Not now
          </Button>
          <Button look="primary" type="submit">
            Save
          </Button>
        </DialogActions>
      </form>
    </FormDialog>
  )
}
