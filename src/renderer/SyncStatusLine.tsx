import { useSelector, type ReadonlyStore } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { SyncStatus } from '../shared/types'
import { SyncLine } from './kit/window/SyncLine'

/** The sync line with what the stores hold. */
export function SyncStatusLine({
  status,
  refreshing,
  ...rest
}: {
  status: Pick<ReadonlyStore<SyncStatus>, 'get' | 'subscribe'>
  refreshing: Pick<ReadonlyStore<boolean>, 'get' | 'subscribe'>
  use24Hour: boolean
  onRetry: () => void
}): JSX.Element {
  return <SyncLine status={useSelector(status)} refreshing={useSelector(refreshing)} {...rest} />
}
