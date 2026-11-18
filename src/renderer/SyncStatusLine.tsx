import { useSelector, type ReadonlyStore } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { SyncStatus } from '../shared/types'
import { formatTime } from './dates'

const LABELS: Record<SyncStatus['state'], string> = {
  ok: 'Connected',
  offline: 'Offline',
  error: 'Cannot sync',
}

/**
 * The line at the bottom of the sidebar that says whether MyCal reaches the accounts. Without a
 * connection it says so and from when the events on screen are; a click tries again.
 */
export function SyncStatusLine({
  status,
  use24Hour,
  onRetry,
}: {
  status: Pick<ReadonlyStore<SyncStatus>, 'get' | 'subscribe'>
  use24Hour: boolean
  onRetry: () => void
}): JSX.Element {
  const { state, lastSuccess, message } = useSelector(status)
  const since = lastSuccess === null ? null : formatTime(new Date(lastSuccess), use24Hour)
  if (state === 'ok') {
    return (
      <div className="sync-status" data-state={state} role="status">
        <span className="sync-dot" />
        <span>{LABELS.ok}</span>
        {since !== null && <span className="sync-detail">Updated {since}</span>}
      </div>
    )
  }
  return (
    <button
      type="button"
      className="sync-status"
      data-state={state}
      title={`${message}. Click to try again.`}
      onClick={onRetry}
    >
      <span className="sync-dot" />
      <span role="status">{LABELS[state]}</span>
      <span className="sync-detail">{since === null ? 'Saved events' : `Events as of ${since}`}</span>
    </button>
  )
}
