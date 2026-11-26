import type { JSX } from 'react'

export function CalendarNotice({ message, onDismiss }: { message: string; onDismiss?: () => void }): JSX.Element {
  return (
    <div className="mx-2 my-1 rounded border border-(--mc-line) p-2 text-xs">
      <p role="status" className="wrap-anywhere">
        {message}
      </p>
      {onDismiss && (
        <button type="button" className="mt-1 underline" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  )
}
