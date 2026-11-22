import { useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
import type { JSX } from 'react'

import type { SyncStatus } from '../shared/types'
import { SyncLine } from './kit/window/SyncLine'

/** The sync line with what the atoms hold. */
export function SyncStatusLine({
  status,
  refreshing,
  ...rest
}: {
  status: Atom.Atom<SyncStatus>
  refreshing: Atom.Atom<boolean>
  use24Hour: boolean
  onRetry: () => void
}): JSX.Element {
  return <SyncLine status={useAtomValue(status)} refreshing={useAtomValue(refreshing)} {...rest} />
}
