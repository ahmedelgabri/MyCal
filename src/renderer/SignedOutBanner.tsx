import { useQuery } from '@tanstack/react-query'
import type { JSX } from 'react'

import type { AccountWithCalendars } from '../shared/types'
import { Button } from './kit/Button'
import { Banner } from './kit/Notice'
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
    <>
      {signedOut.map((account) => (
        <Banner
          key={account.id}
          urgent
          actions={
            <Button
              look="primary"
              size="s"
              onClick={() => {
                onSignIn(account)
              }}
            >
              Sign in again
            </Button>
          }
        >
          MyCal is signed out of <strong>{account.email}</strong>. Its events may be out of date, and changes wait until
          you sign in.
        </Banner>
      ))}
    </>
  )
}
