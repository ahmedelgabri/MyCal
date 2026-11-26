import { Data, Effect } from 'effect'

import { REQUEST_ARGS, type CalendarApi, type CalendarBridge, type Request } from '../shared/api'
import { received } from '../shared/errors'
import { errorText } from './error-text'

/** `CalendarApi` in the window: each request an Effect that sends it when it runs. */
/** The main process could not do what was asked; `message` is what the user reads. */
export class RequestFailed extends Data.TaggedError('RequestFailed')<{ message: string }> {}

export type CalendarEffects = {
  [K in keyof CalendarApi]: CalendarApi[K] extends (...args: infer Args) => Promise<infer Value>
    ? (...args: Args) => Effect.Effect<Value, RequestFailed>
    : CalendarApi[K]
}

const isRequest = (name: string): name is Request => Object.hasOwn(REQUEST_ARGS, name)

/**
 * The main process over the preload's bridge. A request fails with what the user reads, from the typed
 * error the main process failed with; listeners, such as `onRefresh`, are the bridge's own. The bridge is
 * looked up at each call, so a page without it, such as a story, can load this module.
 */
const bridge = (): CalendarBridge => window.calendarBridge

export const calendar = new Proxy({} as CalendarEffects, {
  get: (_target, name: string): unknown => {
    if (!isRequest(name)) return bridge()[name as keyof CalendarBridge]
    return (...args: unknown[]): Effect.Effect<unknown, RequestFailed> =>
      Effect.tryPromise({
        try: async () => (bridge()[name] as (...sent: unknown[]) => ReturnType<CalendarBridge[Request]>)(...args),
        catch: (error) => new RequestFailed({ message: errorText(error) }),
      }).pipe(
        Effect.flatMap((answer) =>
          answer.ok
            ? Effect.succeed(answer.value)
            : Effect.fail(new RequestFailed({ message: errorText(received(answer.error)) })),
        ),
      )
  },
})
