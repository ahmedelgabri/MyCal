import { useRef, useState, type JSX } from 'react'

import type { Account } from '../../../shared/types'
import { errorText } from '../../calendar-api'
import { Button } from '../Button'
import { TextField } from '../Field'
import { Link } from '../Link'

const ICLOUD_PASSWORD_HELP = 'https://support.apple.com/en-us/102654'

export function ICloudForm({
  onConnected,
  reconnect,
}: {
  onConnected: (account: Account) => void
  reconnect?: Pick<Account, 'id' | 'email'>
}): JSX.Element {
  const email = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function connect(): void {
    const field = password.current
    if (!field || !email.current || submitting.current) return
    submitting.current = true
    const submitted = field.value.trim()
    field.value = ''
    setBusy(true)
    setError(undefined)
    void window.calendar
      .connectICloud(email.current.value, submitted, reconnect?.id)
      .then(onConnected)
      .catch((failure: unknown) => {
        setError(errorText(failure))
      })
      .finally(() => {
        submitting.current = false
        setBusy(false)
      })
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        connect()
      }}
    >
      <p>
        Create an <Link href={ICLOUD_PASSWORD_HELP}>app-specific password</Link> named MyCal in your Apple Account. Do
        not enter your regular Apple Account password.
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
      {error !== undefined && <p role="alert">{error}</p>}
      <Button look="primary" type="submit" disabled={busy}>
        {busy ? 'Checking iCloud…' : 'Connect to iCloud'}
      </Button>
    </form>
  )
}
