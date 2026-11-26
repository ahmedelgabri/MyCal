import { Data, Effect } from 'effect'

import type { RequestFailed } from './calendar-api'
import { confirmAction } from './Dialogs'

/** The user closed a dialog or said no: the action stops there, and nothing is sent. */
export class Cancelled extends Data.TaggedError('Cancelled') {}

/** A dialog's answer, or a file's; closing the dialog, or picking no file, answers null and cancels the action. */
export const answer = <A, E = never>(dialog: Effect.Effect<A | null, E>): Effect.Effect<A, E | Cancelled> =>
  dialog.pipe(Effect.flatMap((value) => (value === null ? Effect.fail(new Cancelled()) : Effect.succeed(value))))

/** A yes from the user; anything else, closing the dialog too, cancels the action. */
export const agreed = (dialog: Effect.Effect<boolean | null>): Effect.Effect<void, Cancelled> =>
  dialog.pipe(
    Effect.filterOrFail(
      (yes) => yes === true,
      () => new Cancelled(),
    ),
    Effect.asVoid,
  )

export const confirmed = (question: string, action: string, note?: string): Effect.Effect<void, Cancelled> =>
  agreed(confirmAction(question, action, note))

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

/**
 * Starts an effect where something outside Effect asks for it, such as a click or a message from the main
 * process. What fails in it shows as a page error, as something unexpected should.
 */
export const run = (effect: Effect.Effect<unknown, unknown>): void => {
  void Effect.runPromise(effect)
}
