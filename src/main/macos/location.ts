import { Effect } from 'effect'

import { HelperFailed } from '../../shared/errors'
import type { MacAccess } from '../../shared/types'
import { errorMessage } from '../settle'
import type { Locator } from './eventkit'

interface Answer {
  status: MacAccess
  latitude?: number
  longitude?: number
}

/** The Node-API module built from native/location/location.m. Each call answers once. */
interface LocationModule {
  status: (done: (answer: Answer) => void) => void
  locate: (done: (answer: Answer) => void) => void
}

/**
 * Asks Core Location from MyCal's own process. Location Services keeps its switch only for an app that
 * Launch Services knows; asked from the EventKit helper, a bare program, the switch went back off.
 */
export function moduleLocator(file: string): Locator {
  let opened: LocationModule | undefined
  const open = Effect.try({
    try: () => {
      if (!opened) {
        const native = { exports: {} }
        process.dlopen(native, file)
        opened = native.exports as LocationModule
      }
      return opened
    },
    catch: (error) => new HelperFailed({ command: 'location', message: errorMessage(error) }),
  })
  const answer = (command: 'status' | 'locate'): Effect.Effect<Answer, HelperFailed> =>
    Effect.flatMap(open, (module) =>
      Effect.callback<Answer>((resume) => {
        module[command]((found) => {
          resume(Effect.succeed(found))
        })
      }),
    )
  return {
    status: Effect.map(answer('status'), (found) => found.status),
    find: Effect.map(answer('locate'), (found) => ({
      access: found.status,
      latitude: found.latitude,
      longitude: found.longitude,
    })),
  }
}
