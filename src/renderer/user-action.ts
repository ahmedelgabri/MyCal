import { Data, Effect } from 'effect'

import { errorText } from './calendar-api'
import { confirmAction } from './Dialogs'

/** The user closed a dialog or said no: the action stops there, and nothing is sent. */
export class Cancelled extends Data.TaggedError('Cancelled') {}

/** The main process could not do what was asked; `message` is what the user reads. */
export class RequestFailed extends Data.TaggedError('RequestFailed')<{ message: string }> {}

/** A dialog's answer; closing it, which answers null, cancels the action. */
export const answer = <A>(dialog: () => Promise<A | null>): Effect.Effect<A, Cancelled> =>
  Effect.promise(dialog).pipe(
    Effect.flatMap((value) => (value === null ? Effect.fail(new Cancelled()) : Effect.succeed(value))),
  )

/** A yes from the user; anything else cancels the action. */
export const agreed = (dialog: () => Promise<boolean>): Effect.Effect<void, Cancelled> =>
  Effect.promise(dialog).pipe(
    Effect.filterOrFail(
      (yes) => yes,
      () => new Cancelled(),
    ),
    Effect.asVoid,
  )

export const confirmed = (question: string, action: string, note?: string): Effect.Effect<void, Cancelled> =>
  agreed(async () => confirmAction(question, action, note))

/** A request to the main process, or anything else that may fail with words for the user. */
export const request = <A>(send: () => Promise<A>): Effect.Effect<A, RequestFailed> =>
  Effect.tryPromise({ try: send, catch: (error) => new RequestFailed({ message: errorText(error) }) })

/** An action to its end: a cancel stops it quietly, and a failure is shown with `show`. */
export const settled =
  (show: (message: string) => void) =>
  (action: Effect.Effect<void, Cancelled | RequestFailed>): Effect.Effect<void> =>
    action.pipe(
      Effect.catchTags({
        Cancelled: () => Effect.void,
        RequestFailed: (error) => Effect.sync(() => show(error.message)),
      }),
    )
