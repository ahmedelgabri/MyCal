import { execFile } from 'node:child_process'

import { Effect, Schema } from 'effect'

import { HelperFailed, HelperTimedOut } from '../../shared/errors'
import { ContactSchema, MacAccessSchema, type Contact, type MacAccess, type MacPlace } from '../../shared/types'
import { errorMessage } from '../settle'

/** How long a helper command may take. */
const HELPER_TIMEOUT_MS = 15_000
/**
 * How long a request for the Mac's place may take, its question included. macOS does not always answer:
 * with MyCal off in Location Services it showed no question and reported nothing, and the switch waited
 * for ever. Ended, the request fails, and the window says where to allow MyCal.
 */
const PLACE_TIMEOUT_MS = 30_000

type HelperError = HelperFailed | HelperTimedOut

/** Runs the helper once. Interrupted, as by a time limit, it ends the helper through the abort signal. */
export const runHelper = (path: string, args: string[], input?: string): Effect.Effect<string, HelperFailed> =>
  Effect.callback<string, HelperFailed>((resume, signal) => {
    const command = args[0] ?? ''
    const child = execFile(path, args, { maxBuffer: 32 * 1024 * 1024, signal }, (err, stdout, stderr) => {
      if (err) resume(Effect.fail(new HelperFailed({ command, message: stderr.trim() || err.message })))
      else resume(Effect.succeed(stdout))
    })
    // Read commands ignore their input and can exit before it is written, which closes the pipe (EPIPE).
    // That is expected; a real failure still shows in the exit code and stderr above.
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') resume(Effect.fail(new HelperFailed({ command, message: error.message })))
    })
    child.stdin?.end(input ?? '')
  })

const helperDecoders = new WeakMap<
  Schema.Decoder<unknown>,
  (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>
>()

const helperDecoderFor = <A>(schema: Schema.Decoder<A>): ((input: unknown) => Effect.Effect<A, Schema.SchemaError>) => {
  let read = helperDecoders.get(schema)
  if (read === undefined) {
    read = Schema.decodeUnknownEffect(Schema.fromJsonString(schema))
    helperDecoders.set(schema, read)
  }
  return read as (input: unknown) => Effect.Effect<A, Schema.SchemaError>
}

/** Runs the helper once and reads the JSON it prints, as `schema` reads it. */
export const helperJson = <A>(
  path: string,
  args: string[],
  schema: Schema.Decoder<A>,
  input?: string,
): Effect.Effect<A, HelperFailed> => {
  const command = args[0] ?? ''
  const read = helperDecoderFor(schema)
  return runHelper(path, args, input).pipe(
    Effect.flatMap((out) =>
      read(out).pipe(
        Effect.mapError(
          (error) =>
            new HelperFailed({ command, message: `MyCal cannot read the helper's ${command}: ${errorMessage(error)}` }),
        ),
      ),
    ),
  )
}

/** A time limit for one helper command. 0 sets none: a macOS question waits for the user. */
const within =
  (command: string, ms: number) =>
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E | HelperTimedOut> =>
    ms === 0
      ? effect
      : effect.pipe(
          Effect.timeoutOrElse({
            duration: ms,
            orElse: () =>
              Effect.fail(
                new HelperTimedOut({ command, message: `The helper's ${command} took longer than ${ms} ms.` }),
              ),
          }),
        )

/** Whether macOS lets MyCal in, as the helper answers a status or a request. */
const StatusSchema = Schema.Struct({ status: MacAccessSchema })
/** Asks macOS where this Mac is: MyCal's location module, or the fake helper in tests. See location.ts. */
export interface Locator {
  /** The place when MyCal may know it. With `ask`, macOS shows its question the first time; without, it never does. */
  locate: (ask: boolean) => Effect.Effect<MacPlace, HelperError>
  /** Places and addresses Apple Maps has for the text. The text goes to Apple. */
  places: (text: string) => Effect.Effect<MapPlace[], HelperError>
}

/** A place Apple Maps found: its name, and where it is, such as its street and town. */
const MapPlaceSchema = Schema.Struct({ title: Schema.String, subtitle: Schema.String })
export type MapPlace = typeof MapPlaceSchema.Type
export const MapPlacesSchema = Schema.mutable(Schema.Array(MapPlaceSchema))

export interface MacServices {
  /** Whether MyCal may read macOS Contacts. With `ask`, macOS shows its prompt the first time. */
  contactsAccess: (ask: boolean) => Effect.Effect<MacAccess, HelperError>
  /** Where this Mac is. With `ask`, macOS shows its prompt the first time; without, it is read only when allowed before. */
  place: (ask: boolean) => Effect.Effect<MacPlace, HelperError>
  /** People in macOS Contacts whose name or mail address has the text. Nothing without access. */
  searchContacts: (text: string, limit: number) => Effect.Effect<Contact[], HelperError>
  /** Places Apple Maps has for the text, each once. Nothing when it does not answer in time. */
  searchMapPlaces: (text: string) => Effect.Effect<MapPlace[]>
}

const ContactsSchema = Schema.mutable(Schema.Array(ContactSchema))

export function makeMacServices(helperPath: string, locator: Locator): MacServices {
  const supported = process.platform === 'darwin'
  const call = <A>(
    schema: Schema.Decoder<A>,
    args: string[],
    request?: unknown,
    limitMs = HELPER_TIMEOUT_MS,
  ): Effect.Effect<A, HelperError> => {
    const input = request === undefined ? undefined : JSON.stringify(request)
    return helperJson(helperPath, args, schema, input).pipe(within(args[0] ?? '', limitMs))
  }
  return {
    contactsAccess: (shouldAsk) => {
      if (!supported) return Effect.succeed('unsupported')
      const answer = shouldAsk
        ? call(StatusSchema, ['contacts-request'], undefined, 0)
        : call(StatusSchema, ['contacts-status'])
      return answer.pipe(Effect.map(({ status }) => status))
    },

    place: Effect.fn('mac.place')(function* (shouldAsk) {
      if (!supported) return { access: 'unsupported' as const }
      return yield* locator.locate(shouldAsk).pipe(within('location', PLACE_TIMEOUT_MS))
    }),

    searchMapPlaces: (text) =>
      supported
        ? locator.places(text).pipe(
            within('places', PLACE_TIMEOUT_MS),
            Effect.map((found) => [
              ...new Map(found.map((place) => [`${place.title}\n${place.subtitle}`, place])).values(),
            ]),
            // No suggestions is all that a search that fails or takes too long costs.
            // oxlint-disable-next-line mycal/logged-ignore -- Offline, each letter typed would fail again.
            Effect.orElseSucceed((): MapPlace[] => []),
          )
        : Effect.succeed([]),

    // Use stdin so the search text stays out of the process list.
    searchContacts: (text, limit) =>
      supported ? call(ContactsSchema, ['contacts'], { text, limit }) : Effect.succeed([]),
  }
}
