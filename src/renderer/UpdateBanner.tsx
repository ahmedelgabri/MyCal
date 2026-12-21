import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { useState, type JSX } from 'react'

import { calendar } from './calendar-api'
import { run } from './dom-effects'
import { readyMessage, UpdateNotice } from './kit/UpdateNotice'
import { readSetting, writeSetting } from './storage'

const DISMISSED_KEY = 'update-dismissed'

export const readyUpdate = Atom.make(calendar.readyUpdate())

export const checkForUpdate = calendar.checkForUpdate().pipe(
  Effect.map((update) => {
    if (update === 'unavailable') return 'Update checks are unavailable in this build.'
    return update ? readyMessage(update.version) : 'Up to date.'
  }),
  Effect.orElseSucceed(() => 'Could not check or download the update. Try again later.'),
)

export function UpdateBanner(): JSX.Element | null {
  const update = AsyncResult.getOrElse(useAtomValue(readyUpdate), () => null)
  const [dismissed, setDismissed] = useState(() => readSetting(DISMISSED_KEY))

  if (!update || update.version === dismissed) return null
  return (
    <UpdateNotice
      update={update}
      onRestart={() => run(calendar.restartToUpdate())}
      onDismiss={() => {
        writeSetting(DISMISSED_KEY, update.version)
        setDismissed(update.version)
      }}
    />
  )
}
