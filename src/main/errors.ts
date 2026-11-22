/**
 * The main process's typed errors. Each is a tagged class, so an effect's type says which failures it
 * can have, and callers handle them by tag.
 */
import { Data } from 'effect'

/** The macOS helper ended with an error. It says what on stderr; that beats Node's generic "Command failed". */
export class HelperFailed extends Data.TaggedError('HelperFailed')<{ command: string; message: string }> {}

/** The macOS helper took longer than its time limit and was ended. */
export class HelperTimedOut extends Data.TaggedError('HelperTimedOut')<{ command: string; message: string }> {}

/** A file in MyCal's folder could not be read or written. */
export class StoreFailed extends Data.TaggedError('StoreFailed')<{ file: string; message: string }> {}

/** The Keychain could not encrypt or decrypt a secret. */
export class KeychainFailed extends Data.TaggedError('KeychainFailed')<{ message: string }> {}

/** An account MyCal does not hold. */
export class UnknownAccount extends Data.TaggedError('UnknownAccount')<{ id: string; message: string }> {}

/** What the user typed is not what MyCal can use; the message says what to change. */
export class InvalidInput extends Data.TaggedError('InvalidInput')<{ message: string }> {}
