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

/** A provider refused a request. With its HTTP status, so a caller can tell "sign in again" (401) from the rest. */
export class ApiError extends Data.TaggedError('ApiError')<{ status: number; message: string }> {}

/**
 * The provider no longer accepts a refresh token: the user took MyCal's access away, changed the
 * password, or the sign-in ran out. Only a new sign-in helps.
 */
export class SignInExpiredError extends Data.TaggedError('SignInExpiredError')<{ message: string }> {}

/** The account must be signed in to again before it takes requests. What it was asked can wait for that. */
export class SignedOutError extends Data.TaggedError('SignedOutError')<{ message: string }> {}

/** A request got no answer: no connection. */
export class Offline extends Data.TaggedError('Offline')<{ message: string }> {}

/** A request did not get its whole answer within its time limit. */
export class TimedOut extends Data.TaggedError('TimedOut')<{ message: string }> {}

/** An answer that is not what MyCal expected, such as an error page where JSON should be. */
export class BadAnswer extends Data.TaggedError('BadAnswer')<{ message: string }> {}

/** The sign-in in the browser did not end with a code: it was cancelled, did not match, or took too long. */
export class SignInFailed extends Data.TaggedError('SignInFailed')<{ message: string }> {}

/** There is no OAuth client to sign in with yet. */
export class MissingClient extends Data.TaggedError('MissingClient')<{ message: string }> {}

/** What the user asked for is something MyCal or the calendar cannot do; the message says what to do instead. */
export class NotSupported extends Data.TaggedError('NotSupported')<{ message: string }> {}

/** The calendar asked for is not there, or not visible to this account. */
export class NotFound extends Data.TaggedError('NotFound')<{ message: string }> {}

/** An answer to an invitation the user is not a guest of. */
export class NotAGuest extends Data.TaggedError('NotAGuest')<{ message: string }> {}

/** macOS did not do what MyCal asked of it outside the window: open a link or a settings page, copy text, or show a file dialog. */
export class DesktopFailed extends Data.TaggedError('DesktopFailed')<{ message: string }> {}

/** A file to import could not be read as a calendar; `file` is its name, without the folders. */
export class ImportFailed extends Data.TaggedError('ImportFailed')<{ file: string; message: string }> {}

/** A block could not be made or removed; the message says why and what is left on the calendar. */
export class BlockFailed extends Data.TaggedError('BlockFailed')<{ message: string }> {}

/** Every typed failure the window can be sent, by its tag. */
const SENT_KINDS = {
  HelperFailed,
  HelperTimedOut,
  StoreFailed,
  KeychainFailed,
  UnknownAccount,
  InvalidInput,
  ApiError,
  SignInExpiredError,
  SignedOutError,
  Offline,
  TimedOut,
  BadAnswer,
  SignInFailed,
  MissingClient,
  NotSupported,
  NotFound,
  NotAGuest,
  ImportFailed,
  DesktopFailed,
  BlockFailed,
}

/**
 * A failure as it goes from the main process to the window: its tag and its fields, as plain data.
 * Electron's `contextBridge` keeps only an error's message, so the class and its fields go this way.
 */
export interface SentError {
  tag: string
  fields: Record<string, unknown>
}

export function sendable(error: unknown): SentError {
  if (!(error instanceof Error)) return { tag: 'Error', fields: { message: String(error) } }
  // A tagged error's fields are its own properties, with its tag.
  const { _tag: tag, ...fields }: Record<string, unknown> = Object.fromEntries(Object.entries(error))
  return { tag: typeof tag === 'string' ? tag : 'Error', fields: { ...fields, message: error.message } }
}

/** The failure the main process sent, as its own class; one the window does not know is a plain Error. */
export function received({ tag, fields }: SentError): Error {
  const Kind = Object.hasOwn(SENT_KINDS, tag) ? SENT_KINDS[tag as keyof typeof SENT_KINDS] : undefined
  // Each class takes the fields it was sent with.
  return Kind ? new Kind(fields as never) : new Error(String(fields['message']))
}
