import { Effect } from 'effect'

import { HelperFailed } from '../../shared/errors'
import type { MacAccess } from '../../shared/types'
import { errorMessage } from '../settle'
import type { Locator } from './eventkit'

/** The Node-API module built from native/location/location.m. */
interface LocationModule {
  status: () => MacAccess
  locate: (done: (place: { status: MacAccess; latitude?: number; longitude?: number }) => void) => void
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
  return {
    status: Effect.map(open, (module) => module.status()),
    find: Effect.flatMap(open, (module) =>
      Effect.callback((resume) => {
        module.locate((place) => {
          resume(Effect.succeed({ access: place.status, latitude: place.latitude, longitude: place.longitude }))
        })
      }),
    ),
  }
}
