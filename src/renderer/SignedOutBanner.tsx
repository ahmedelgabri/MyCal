import { useAtomValue } from '@effect/atom-react'
import type { JSX } from 'react'

import type { AccountWithCalendars } from '../shared/types'
import { SignedOutNotice } from './kit/Notice'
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
        <SignedOutNotice key={account.id} account={account} onSignIn={() => onSignIn(account)} />
      ))}
    </>
  )
}
