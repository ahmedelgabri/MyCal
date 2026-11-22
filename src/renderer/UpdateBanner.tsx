import { useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useEffect, useState, type JSX } from 'react'

import type { Update } from '../shared/types'
import { versionAtom } from './app-version'
import { Button, buttonClass } from './kit/Button'
import { Cross } from './kit/icons'
import { Banner } from './kit/Notice'
import type { SettingsStore } from './settings'
import { readSetting, writeSetting } from './storage'

const DAY_MS = 24 * 60 * 60 * 1000
/** The version the user said "Later" to; a release after it is told again. */
const DISMISSED_KEY = 'update-dismissed'

/** The newer release, looked for now and then once a day, while Settings allows it. */
function useUpdate(enabled: boolean): Update | null {
  const [update, setUpdate] = useState<Update | null>(null)
  useEffect(() => {
    let current = true
    const check = async (): Promise<void> => {
      if (!enabled) return
      const found = await window.calendar.checkForUpdate().catch(() => null)
      if (current) setUpdate(found)
    }
    void check()
    const timer = setInterval(() => {
      void check()
    }, DAY_MS)
    return (): void => {
      current = false
      clearInterval(timer)
    }
  }, [enabled])
  return enabled ? update : null
}

/** One line above the calendar when a newer MyCal is out: where to get it, and how with Homebrew. */
export function UpdateBanner({ settings }: { settings: SettingsStore }): JSX.Element | null {
  const { checkForUpdates } = useAtomValue(settings.state)
  const update = useUpdate(checkForUpdates)
  const [dismissed, setDismissed] = useState(() => readSetting(DISMISSED_KEY))
  const current = AsyncResult.getOrElse(useAtomValue(versionAtom), () => '')

  if (!update || update.version === dismissed) return null
  const { command } = update
  return (
    <Banner
      id="update-banner"
      actions={
        <>
          {command !== undefined && (
            <Button
              size="s"
              title={command}
              onClick={() => {
                void window.calendar.copyText(command)
              }}
            >
              Copy Homebrew command
            </Button>
          )}
          <a
            className={buttonClass({ look: command === undefined ? 'plain' : 'quiet', size: 's' })}
            href={update.url}
            target="_blank"
            rel="noreferrer"
          >
            Release notes
          </a>
          <Button
            size="icon-s"
            look="quiet"
            aria-label="Later"
            onClick={() => {
              writeSetting(DISMISSED_KEY, update.version)
              setDismissed(update.version)
            }}
          >
            <Cross />
          </Button>
        </>
      }
    >
      <strong>MyCal {update.version} is out.</strong> You have {current}.
    </Banner>
  )
}
