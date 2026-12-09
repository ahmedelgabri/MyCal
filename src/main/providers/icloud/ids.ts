import { createHash } from 'node:crypto'

import { ApiError } from '../../../shared/errors'

/** Whether an HTTP ETag is a strong validator (quoted, non-weak). */
export const strong = (tag: string | null): tag is string => tag !== null && /^"[!#-~]+"$/u.test(tag)

/** The resource name of a block made from this UID: the same rule as every event MyCal makes on iCloud. */
export const icloudBlockId = (uid: string): string => `${createHash('sha256').update(uid).digest('hex')}.ics`

/** The write did not reach the calendar for certain, so the queue may send it again under its condition. */
export class ICloudWriteNotApplied extends ApiError {}
