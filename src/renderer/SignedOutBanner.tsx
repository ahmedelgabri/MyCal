import { useAtomValue } from '@effect/atom-react'
import type { JSX } from 'react'

import type { AccountWithCalendars } from '../shared/types'
import { Button } from './kit/Button'
import { Banner } from './kit/Notice'
import { accountsAnswer } from './sources'

/**
 * One line above the calendar for each account MyCal is signed out of: Google took the sign-in back,
 * for example after a password change. Until the user signs in again, MyCal shows what it holds.
 */
export function SignedOutBanner({
  onSignIn,
}: {
  onSignIn: (account: AccountWithCalendars) => void
}): JSX.Element | null {
  const signedOut = (useAtomValue(accountsAnswer)?.accounts ?? []).filter((account) => account.needsSignIn === true)
  if (signedOut.length === 0) return null
  return (
    <>
      {signedOut.map((account) => (
        <Banner
          key={account.id}
          urgent
          actions={
            <Button
              size="s"
              onClick={() => {
                onSignIn(account)
              }}
            >
              Sign in again
            </Button>
          }
        >
          <strong>{account.email} is signed out.</strong>{' '}
          {account.provider === 'icloud'
            ? 'Its events may be out of date. Reconnect to make changes.'
            : 'Its events may be out of date, and changes wait until you sign in.'}
        </Banner>
      ))}
    </>
  )
}
