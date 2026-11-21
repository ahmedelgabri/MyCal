import type { JSX } from 'react'

import type { SyncStatus } from '../../../shared/types'
import { formatTime } from '../../dates'

const LABELS: Record<SyncStatus['state'], string> = {
  ok: 'Connected',
  offline: 'Offline',
  error: 'Cannot sync',
}

/**
 * The line at the bottom of the sidebar that says whether MyCal reaches the accounts. Without a
 * connection it says so and from when the events on screen are. A click asks the accounts again.
 */
export function SyncLine({
  status,
  refreshing,
  use24Hour,
  onRetry,
}: {
  status: SyncStatus
  /** MyCal is asking the accounts now. */
  refreshing: boolean
  use24Hour: boolean
  onRetry: () => void
}): JSX.Element {
  const { state, lastSuccess, message } = status
  const since = lastSuccess === null ? null : formatTime(new Date(lastSuccess), use24Hour)
  const detail =
    state === 'ok' ? since !== null && `Updated ${since}` : since === null ? 'Saved events' : `Events as of ${since}`
  return (
    <button
      type="button"
      className="sync-status"
      id="sync-status"
      data-state={state}
      aria-busy={refreshing}
      title={state === 'ok' ? 'Refresh' : `${message}. Click to try again.`}
      onClick={onRetry}
    >
      <span className="sync-dot" />
      <span role="status">{LABELS[state]}</span>
      {detail !== false && <span className="sync-detail">{detail}</span>}
      <svg className="sync-refresh" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.4h-2.4" />
      </svg>
    </button>
  )
}
