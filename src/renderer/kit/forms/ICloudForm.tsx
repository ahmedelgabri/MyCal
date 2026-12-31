import { Effect } from 'effect'
import { useRef, useState, type JSX } from 'react'

import type { Account } from '../../../shared/types'
import { useLatestRun } from '../../dom-effects'
import { Button } from '../Button'
import { TextField } from '../Field'
import { Link } from '../Link'
import { FormDialog, type Close } from './FormDialog'

const APPLE_ACCOUNT = 'https://account.apple.com/account/manage'
const ICLOUD_PASSWORD_HELP = 'https://support.apple.com/en-us/102654'

type FormState = { busy?: boolean; error?: string }

export interface ICloudFormProps {
  connect: (email: string, password: string, reconnectId?: string) => Effect.Effect<Account, { message: string }>
  onConnected: (account: Account) => void
  reconnect?: Pick<Account, 'id' | 'email'>
  initial?: FormState
}

export function ReconnectICloudDialog({
  close,
  ...props
}: Omit<ICloudFormProps, 'onConnected'> & { close: Close<Account> }): JSX.Element {
  return (
    <FormDialog title="Reconnect iCloud" width="form" onClose={() => close(null)}>
      <ICloudForm {...props} onConnected={close} />
    </FormDialog>
  )
}

export function ICloudForm({ connect, onConnected, reconnect, initial }: ICloudFormProps): JSX.Element {
  const email = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<FormState>(initial ?? {})
  const run = useLatestRun()
  const busy = state.busy === true

  function submit(): void {
    const field = password.current
    if (!field || !email.current || busy) return
    const address = email.current.value
    const submitted = field.value.trim()
    field.value = ''
    setState({ busy: true })
    run(
      connect(address, submitted, reconnect?.id).pipe(
        Effect.match({
          onSuccess: (account) => {
            setState({})
            onConnected(account)
          },
          onFailure: (error) => {
            setState({ error: error.message })
          },
        }),
      ),
    )
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <p>
        In your <Link href={APPLE_ACCOUNT}>Apple Account</Link>, open Sign-In and Security, then App-Specific Passwords,
        and create one named MyCal (<Link href={ICLOUD_PASSWORD_HELP}>how</Link>). Do not enter your regular Apple
        Account password.
      </p>
      <TextField
        ref={email}
        type="email"
        aria-label="Apple Account email"
        placeholder="Apple Account email"
        defaultValue={reconnect?.email}
        autoComplete="off"
        disabled={busy}
        required
      />
      <TextField
        ref={password}
        type="password"
        aria-label="App-specific password"
        placeholder="App-specific password"
        autoComplete="off"
        disabled={busy}
        required
      />
      {state.error !== undefined && <p role="alert">{state.error}</p>}
      <Button look="primary" type="submit" disabled={busy}>
        {busy ? 'Checking iCloud…' : 'Connect to iCloud'}
      </Button>
    </form>
  )
}
