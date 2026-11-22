/**
 * The main process's typed errors. Each is a tagged class, so an effect's type says which failures it
 * can have, and callers handle them by tag.
 */
import { Data } from 'effect'

/** The macOS helper ended with an error. It says what on stderr; that beats Node's generic "Command failed". */
export class HelperFailed extends Data.TaggedError('HelperFailed')<{ command: string; message: string }> {}

/** The macOS helper took longer than its time limit and was ended. */
export class HelperTimedOut extends Data.TaggedError('HelperTimedOut')<{ command: string; message: string }> {}
