import type { JSX } from 'react'

import type { Update } from '../../shared/types'
import { Button, buttonClass } from './Button'
import { Cross } from './icons'
import { Banner } from './Notice'

export const CHECKING = 'Checking for updates…'

export const readyMessage = (version: string): string =>
  `MyCal ${version} is ready. Restart from the menu bar or quit completely to install.`

export function UpdateNotice({
  update,
  onRestart,
  onDismiss,
}: {
  update: Update
  onRestart: () => void
  onDismiss: () => void
}): JSX.Element {
  return (
    <Banner
      id="update-banner"
      actions={
        <>
          <Button size="s" onClick={onRestart}>
            Restart to Update
          </Button>
          <a className={buttonClass({ look: 'quiet', size: 's' })} href={update.url} target="_blank" rel="noreferrer">
            Release notes
          </a>
          <Button size="icon-s" look="quiet" aria-label="Dismiss update" onClick={onDismiss}>
            <Cross />
          </Button>
        </>
      }
    >
      <strong>MyCal {update.version} is ready.</strong>
    </Banner>
  )
}
