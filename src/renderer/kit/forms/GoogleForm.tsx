import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX, ReactNode } from 'react'

import type { GoogleClientStatus } from '../../../shared/types'
import { useLatestRun } from '../../dom-effects'
import { Button } from '../Button'
import { DialogActions } from '../Dialog'
import { TextField } from '../Field'
import { Tick } from '../icons'
import { Link } from '../Link'
import { FormDialog } from './FormDialog'
import type { Close } from './FormDialog'

export const GUIDE_URL = 'https://github.com/ahmedelgabri/MyCal/blob/main/docs/GOOGLE.md'

/** One numbered step of the setup; a step that is done shows a tick in place of its number. */
function Step({
  at,
  done,
  name,
  children,
}: {
  at: number
  done: boolean
  name: string
  children: ReactNode
}): JSX.Element {
  return (
    <li className="grid grid-cols-[22px_1fr] gap-x-2.5 gap-y-1">
      {done ? (
        <span
          role="img"
          aria-label="Done"
          className="grid size-[22px] place-items-center rounded-full bg-(--mc-accent) text-(--mc-on-accent)"
        >
          <Tick className="size-3 stroke-[2.2]" />
        </span>
      ) : (
        <span className="grid size-[22px] place-items-center rounded-full bg-(--mc-field) text-[11.5px] font-semibold text-(--mc-text-2) shadow-[inset_0_0_0_1px_var(--mc-line)]">
          {at}
        </span>
      )}
      <b className="self-center font-semibold">{name}</b>
      <div className="col-start-2 grid gap-1.5 text-(--mc-text-2)">{children}</div>
    </li>
  )
}

export type GoogleSetupResult = 'saved' | 'removed'

/**
 * The Google setup in three steps: make a project, paste its client ID and secret, sign in. `save` stores
 * the two values, or removes the stored ones when it gets null; what it throws is shown in the form.
 * `close` gets what was done; after "saved" the caller starts the sign-in.
 */
export function GoogleForm({
  status,
  save: store,
  close,
}: {
  status: GoogleClientStatus
  save: (client: { id: string; secret: string } | null) => Effect.Effect<void, { message: string }>
  close: Close<GoogleSetupResult>
}): JSX.Element {
  const [id, setId] = useState(status.clientId)
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)

  /** Saves the client, or removes it with null, and closes; a failure stays in the form. */
  const run = useLatestRun()
  const save = (client: { id: string; secret: string } | null): void => {
    run(
      store(client).pipe(
        Effect.match({
          onFailure: (failure) => {
            setError(failure.message)
          },
          onSuccess: () => {
            close(client === null ? 'removed' : 'saved')
          },
        }),
      ),
    )
  }

  const pasted = id.trim() !== '' && secret !== ''
  return (
    <FormDialog
      title="Connect MyCal to Google"
      description="Google lets an app sign in only through a project. MyCal uses one that is yours, so nobody else is between you and your calendar."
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
          save({ id, secret })
        }}
      >
        <ol className="m-0 grid list-none gap-3 p-0">
          <Step at={1} done={status.source !== 'none' || id.trim() !== ''} name="Make a project in Google Cloud">
            <p>
              Enable the Calendar, People and Admin SDK APIs. <Link href={GUIDE_URL}>Open the guide</Link>
            </p>
          </Step>
          <Step at={2} done={pasted} name="Paste what the project gave you">
            <label className="grid gap-1 text-xs">
              Client ID
              <TextField
                type="text"
                placeholder="…apps.googleusercontent.com"
                autoComplete="off"
                spellCheck={false}
                value={id}
                onChange={(e) => {
                  setId(e.currentTarget.value)
                }}
              />
            </label>
            <label className="grid gap-1 text-xs">
              Client secret
              <TextField
                type="password"
                placeholder="Shown once, when you make the client"
                autoComplete="off"
                value={secret}
                onChange={(e) => {
                  setSecret(e.currentTarget.value)
                }}
              />
            </label>
            <p>Both stay on this Mac, encrypted.</p>
          </Step>
          <Step at={3} done={false} name="Sign in">
            <p>In your browser, allow calendar access and read-only access to contacts and Workspace directories.</p>
          </Step>
        </ol>
        {error !== null && <p className="text-(--mc-bad)">{error}</p>}
        <DialogActions>
          {status.source === 'saved' && (
            <Button
              look="quiet"
              className="mr-auto"
              onClick={() => {
                save(null)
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
            Cancel
          </Button>
          <Button look="primary" type="submit">
            Save and sign in
          </Button>
        </DialogActions>
      </form>
    </FormDialog>
  )
}
