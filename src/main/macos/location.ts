import { Effect, Schema } from 'effect'

import { HelperFailed } from '../../shared/errors'
import { MacAccessSchema, SecondaryDateSchema, type MacPlace, type SecondaryDate } from '../../shared/types'
import { errorMessage } from '../settle'
import { helperJson, MapPlacesSchema, type Locator, type MapPlace } from './eventkit'

const AnswerSchema = Schema.Struct({
  status: MacAccessSchema,
  latitude: Schema.optional(Schema.Number),
  longitude: Schema.optional(Schema.Number),
})
type Answer = typeof AnswerSchema.Type

const placeOf = (found: Answer): MacPlace => ({
  access: found.status,
  latitude: found.latitude,
  longitude: found.longitude,
})

/** The Node-API module built from native/location/location.m. Each call answers once. */
interface LocationModule {
  secondaryDates: (kind: string, language: string, first: number) => string
  read: (done: (answer: Answer) => void) => void
  locate: (done: (answer: Answer) => void) => void
  places: (text: string, done: (found: MapPlace[]) => void) => void
}

const decodeDates = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(SecondaryDateSchema).check(Schema.isBetweenLength(128, 128))),
)

export interface DateLabels {
  secondaryDates: (
    kind: string,
    language: string,
    first: number,
  ) => Effect.Effect<readonly SecondaryDate[], HelperFailed>
}

/**
 * Asks Core Location from MyCal's own process. Location Services keeps its switch only for an app that
 * Launch Services knows; asked from the EventKit helper, a bare program, the switch went back off.
 */
export function macModule(file: string): Locator & DateLabels {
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
  const answer = (command: 'read' | 'locate'): Effect.Effect<Answer, HelperFailed> =>
    Effect.flatMap(open, (module) =>
      Effect.callback<Answer>((resume) => {
        module[command]((found) => {
          resume(Effect.succeed(found))
        })
      }),
    )
  return {
    secondaryDates: (kind, language, first) =>
      Effect.flatMap(open, (module) =>
        Effect.try({ try: () => module.secondaryDates(kind, language, first), catch: errorMessage }).pipe(
          Effect.flatMap(decodeDates),
          Effect.mapError((error) => new HelperFailed({ command: 'secondaryDates', message: errorMessage(error) })),
        ),
      ),
    locate: (ask) => Effect.map(answer(ask ? 'locate' : 'read'), placeOf),
    places: (text) =>
      Effect.flatMap(open, (module) =>
        Effect.callback<MapPlace[]>((resume) => {
          module.places(text, (found) => {
            resume(Effect.succeed(found))
          })
        }),
      ),
  }
}

/** The end-to-end tests' stand-in for Core Location: the fake helper answers as macOS would. */
export const fakeLocator = (helperPath: string): Locator => ({
  locate: (ask) => Effect.map(helperJson(helperPath, ['location', ask ? 'ask' : 'read'], AnswerSchema), placeOf),
  places: (text) => helperJson(helperPath, ['places', text], MapPlacesSchema),
})
