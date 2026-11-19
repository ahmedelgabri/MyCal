import { useSelector } from '@tanstack/react-store'
import { useEffect, useState, type JSX } from 'react'

import type { Update } from '../shared/types'
import { Button, buttonVariants } from './components/ui/button'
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
  const { checkForUpdates } = useSelector(settings.state)
  const update = useUpdate(checkForUpdates)
  const [dismissed, setDismissed] = useState(() => readSetting(DISMISSED_KEY))
  if (!update || update.version === dismissed) return null
  const { command } = update
  return (
    <div className="banner" role="status" id="update-banner">
      <div className="banner-row">
        <span>
          A newer MyCal is out: <strong>{update.version}</strong>.
          {command !== undefined && (
            <>
              {' '}
              Upgrade with <code>{command}</code>.
            </>
          )}
        </span>
        <span className="flex gap-2">
          {command !== undefined && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void window.calendar.copyText(command)
              }}
            >
              Copy command
            </Button>
          )}
          <a className={buttonVariants({ size: 'sm' })} href={update.url} target="_blank" rel="noreferrer">
            See the release
          </a>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              writeSetting(DISMISSED_KEY, update.version)
              setDismissed(update.version)
            }}
          >
            Later
          </Button>
        </span>
      </div>
    </div>
  )
}
