import type { JSX } from 'react'

import type { MeetingLink } from '../../shared/meeting'
import { Button, buttonClass } from './Button'
import { Camera } from './icons'

/** In Up next the meeting app is already named, and the block button needs to say which event it acts on. */
export function MeetingActions({
  meeting,
  block,
  upNext,
}: {
  meeting: MeetingLink | undefined
  block: { label: string; run: () => void } | undefined
  upNext?: string
}): JSX.Element | null {
  if (!meeting && !block) return null
  const compact = upNext !== undefined
  const size = compact ? 's' : 'm'
  return (
    <div className={compact ? 'flex flex-wrap gap-1.5' : 'mt-3 ml-5 flex flex-wrap gap-2'}>
      {meeting && (
        <a className={buttonClass({ look: 'primary', size })} href={meeting.url} target="_blank" rel="noreferrer">
          <Camera /> {compact ? 'Join' : `Join ${meeting.app?.name ?? 'meeting'}`}
        </a>
      )}
      {block && (
        <Button
          size={size}
          aria-label={compact ? `Block ${upNext} on another calendar` : undefined}
          onClick={block.run}
        >
          {block.label}
        </Button>
      )}
    </div>
  )
}
