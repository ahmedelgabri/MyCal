import { useQuery } from '@tanstack/react-query'
import type { JSX } from 'react'

import type { AccountWithCalendars } from '../shared/types'
import { Button } from './kit/Button'
import { accountsQuery } from './sources'

/**
 * One line above the calendar for each account MyCal is signed out of: Google took the sign-in back,
 * for example after a password change. Until the user signs in again, MyCal shows what it holds.
 */
export function SignedOutBanner({
  onSignIn,
}: {
  onSignIn: (account: AccountWithCalendars) => void
}): JSX.Element | null {
  const signedOut = (useQuery(accountsQuery).data?.accounts ?? []).filter((account) => account.needsSignIn === true)
  if (signedOut.length === 0) return null
  return (
    <div className="banner" role="alert">
      {signedOut.map((account) => (
        <div className="banner-row" key={account.id} data-account-id={account.id}>
          <span>
            MyCal is signed out of <strong>{account.email}</strong>. Its events may be out of date, and changes wait
            until you sign in.
          </span>
          <Button
            look="primary"
            size="s"
            onClick={() => {
              onSignIn(account)
            }}
          >
            Sign in again
          </Button>
        </div>
      ))}
    </div>
  )
}
