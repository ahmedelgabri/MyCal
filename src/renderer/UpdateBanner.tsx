import { useAtomValue } from '@effect/atom-react'
import { Effect, Schedule, Stream } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { useState, type JSX } from 'react'

import { calendar } from './calendar-api'
import { Button, buttonClass } from './kit/Button'
import { Cross } from './kit/icons'
import { Banner } from './kit/Notice'
import type { SettingsStore } from './settings'
import { versionAtom } from './SettingsDialog'
import { readSetting, writeSetting } from './storage'
import { run } from './user-action'

const DAY_MS = 24 * 60 * 60 * 1000
/** The version the user said "Later" to; a release after it is told again. */
const DISMISSED_KEY = 'update-dismissed'

/** The newer release, looked for at once and then once a day, for as long as a banner reads it. */
const newerRelease = Atom.make(
  Stream.fromEffectSchedule(calendar.checkForUpdate().pipe(Effect.orElseSucceed(() => null)), Schedule.spaced(DAY_MS)),
)

/** One line above the calendar when a newer MyCal is out: where to get it, and how with Homebrew. */
export function UpdateBanner({ settings }: { settings: SettingsStore }): JSX.Element | null {
  const { checkForUpdates } = useAtomValue(settings.state)
  // With nothing reading the release, its check stops until Settings allows it again.
  return checkForUpdates ? <NewerRelease /> : null
}

function NewerRelease(): JSX.Element | null {
  const update = AsyncResult.getOrElse(useAtomValue(newerRelease), () => null)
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
                run(calendar.copyText(command))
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
